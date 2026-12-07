package handlers

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"log"
	"math/big"
	"net/http"
	"strings"
	"sync"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/golang-jwt/jwt/v5"
	"golang.org/x/crypto/bcrypt"

	"nexus/nexus-api/internal/config"
)

const (
	otpTTL         = 10 * time.Minute
	otpCooldownTTL = 60 * time.Second
	otpMaxAttempts = 5
)

type otpRecord struct {
	Hash      string    `json:"hash"`
	Attempts  int       `json:"attempts"`
	ExpiresAt time.Time `json:"expires_at"`
}

// otpMemoryStore provides a thread-safe fallback OTP store when Redis is unavailable (e.g. unit tests).
type otpMemoryStore struct {
	mu        sync.Mutex
	records   map[string]otpRecord
	cooldowns map[string]time.Time
}

func newOTPMemoryStore() *otpMemoryStore {
	return &otpMemoryStore{
		records:   make(map[string]otpRecord),
		cooldowns: make(map[string]time.Time),
	}
}

func generateSixDigitOTP() (string, error) {
	n, err := rand.Int(rand.Reader, big.NewInt(1000000))
	if err != nil {
		return "", err
	}
	return fmt.Sprintf("%06d", n.Int64()), nil
}

func hashOTP(purpose, email, code string) string {
	sum := sha256.Sum256([]byte(fmt.Sprintf("%s:%s:%s", purpose, strings.ToLower(strings.TrimSpace(email)), strings.TrimSpace(code))))
	return hex.EncodeToString(sum[:])
}

func otpRedisKey(purpose, email string) string {
	return fmt.Sprintf("otp:%s:%s", purpose, strings.ToLower(strings.TrimSpace(email)))
}

func otpCooldownKey(purpose, email string) string {
	return fmt.Sprintf("otp:cooldown:%s:%s", purpose, strings.ToLower(strings.TrimSpace(email)))
}

func (h *Handler) checkOTPCooldown(ctx context.Context, purpose, email string) (bool, int) {
	key := otpCooldownKey(purpose, email)
	if h.redis != nil && h.redis.Client() != nil {
		ttl, err := h.redis.Client().TTL(ctx, key).Result()
		if err == nil && ttl > 0 {
			return true, int(ttl.Seconds()) + 1
		}
		return false, 0
	}
	if h.otpMem == nil {
		return false, 0
	}
	h.otpMem.mu.Lock()
	defer h.otpMem.mu.Unlock()
	if exp, ok := h.otpMem.cooldowns[key]; ok && time.Now().Before(exp) {
		return true, int(time.Until(exp).Seconds()) + 1
	}
	return false, 0
}

func (h *Handler) saveOTP(ctx context.Context, purpose, email, code string) error {
	rec := otpRecord{
		Hash:      hashOTP(purpose, email, code),
		Attempts:  0,
		ExpiresAt: time.Now().Add(otpTTL),
	}
	key := otpRedisKey(purpose, email)
	cdKey := otpCooldownKey(purpose, email)

	if h.redis != nil && h.redis.Client() != nil {
		raw, err := json.Marshal(rec)
		if err != nil {
			return err
		}
		pipe := h.redis.Client().TxPipeline()
		pipe.Set(ctx, key, raw, otpTTL)
		pipe.Set(ctx, cdKey, "1", otpCooldownTTL)
		_, err = pipe.Exec(ctx)
		return err
	}

	if h.otpMem != nil {
		h.otpMem.mu.Lock()
		h.otpMem.records[key] = rec
		h.otpMem.cooldowns[cdKey] = time.Now().Add(otpCooldownTTL)
		h.otpMem.mu.Unlock()
	}
	return nil
}

func (h *Handler) verifyAndConsumeOTP(ctx context.Context, purpose, email, code string) (bool, string) {
	key := otpRedisKey(purpose, email)
	cleanCode := strings.TrimSpace(code)
	if len(cleanCode) != 6 {
		return false, "Please enter a valid 6-digit code."
	}

	var rec otpRecord
	found := false

	if h.redis != nil && h.redis.Client() != nil {
		raw, err := h.redis.Client().Get(ctx, key).Result()
		if err == nil {
			if unmarshalErr := json.Unmarshal([]byte(raw), &rec); unmarshalErr == nil {
				found = true
			}
		}
	} else if h.otpMem != nil {
		h.otpMem.mu.Lock()
		r, ok := h.otpMem.records[key]
		if ok && time.Now().Before(r.ExpiresAt) {
			rec = r
			found = true
		}
		h.otpMem.mu.Unlock()
	}

	if !found || time.Now().After(rec.ExpiresAt) {
		return false, "Verification code has expired or was not found. Request a new code."
	}

	if rec.Attempts >= otpMaxAttempts {
		h.deleteOTP(ctx, key)
		return false, "Too many failed attempts. Please request a new code."
	}

	expected := hashOTP(purpose, email, cleanCode)
	if subtle.ConstantTimeCompare([]byte(rec.Hash), []byte(expected)) != 1 {
		rec.Attempts++
		if rec.Attempts >= otpMaxAttempts {
			h.deleteOTP(ctx, key)
			return false, "Too many failed attempts. Please request a new code."
		}
		h.updateOTPAttempts(ctx, key, rec)
		return false, fmt.Sprintf("Invalid verification code (%d attempts remaining).", otpMaxAttempts-rec.Attempts)
	}

	h.deleteOTP(ctx, key)
	return true, ""
}

func (h *Handler) updateOTPAttempts(ctx context.Context, key string, rec otpRecord) {
	remaining := time.Until(rec.ExpiresAt)
	if remaining <= 0 {
		remaining = time.Minute
	}
	if h.redis != nil && h.redis.Client() != nil {
		if raw, err := json.Marshal(rec); err == nil {
			_ = h.redis.Client().Set(ctx, key, raw, remaining).Err()
		}
		return
	}
	if h.otpMem != nil {
		h.otpMem.mu.Lock()
		h.otpMem.records[key] = rec
		h.otpMem.mu.Unlock()
	}
}

func (h *Handler) deleteOTP(ctx context.Context, key string) {
	if h.redis != nil && h.redis.Client() != nil {
		_ = h.redis.Client().Del(ctx, key).Err()
		return
	}
	if h.otpMem != nil {
		h.otpMem.mu.Lock()
		delete(h.otpMem.records, key)
		h.otpMem.mu.Unlock()
	}
}

// resolveEmailFromRequestOrJWT extracts email from the body or falls back to the Bearer JWT email claim.
func (h *Handler) resolveEmailFromRequestOrJWT(c *gin.Context, reqEmail string) string {
	if trimmed := strings.TrimSpace(strings.ToLower(reqEmail)); trimmed != "" {
		return trimmed
	}

	authHeader := c.GetHeader("Authorization")
	if !strings.HasPrefix(authHeader, "Bearer ") {
		return ""
	}
	tokenStr := strings.TrimPrefix(authHeader, "Bearer ")
	jwtSecret := config.DefaultJWTSecret
	if h.cfg != nil && h.cfg.JWTSecret != "" {
		jwtSecret = h.cfg.JWTSecret
	}

	tok, err := jwt.Parse(tokenStr, func(t *jwt.Token) (interface{}, error) {
		if _, ok := t.Method.(*jwt.SigningMethodHMAC); !ok {
			return nil, fmt.Errorf("unexpected signing method")
		}
		return []byte(jwtSecret), nil
	})
	if err != nil || !tok.Valid {
		return ""
	}
	if claims, ok := tok.Claims.(jwt.MapClaims); ok {
		if email, ok := claims["email"].(string); ok {
			return strings.TrimSpace(strings.ToLower(email))
		}
	}
	return ""
}

type otpSendRequest struct {
	Email string `json:"email"`
}

type otpVerifyRequest struct {
	Email string `json:"email"`
	Code  string `json:"code" binding:"required"`
}

type passwordResetRequest struct {
	Email string `json:"email" binding:"required,email"`
}

type passwordResetConfirmRequest struct {
	Email       string `json:"email" binding:"required,email"`
	Code        string `json:"code" binding:"required"`
	NewPassword string `json:"new_password" binding:"required,min=8"`
}

// SendVerificationOTP handles POST /api/auth/otp/send.
func (h *Handler) SendVerificationOTP(c *gin.Context) {
	ctx := c.Request.Context()

	var req otpSendRequest
	_ = c.ShouldBindJSON(&req)

	email := h.resolveEmailFromRequestOrJWT(c, req.Email)
	if email == "" {
		c.JSON(http.StatusBadRequest, gin.H{"error": "Email address is required."})
		return
	}

	if _, err := h.db.GetUserByEmail(ctx, email); err != nil {
		// Avoid leaking account existence
		c.JSON(http.StatusOK, gin.H{
			"success":  true,
			"message":  "If an account exists for that email, a 6-digit verification code has been sent.",
			"delivery": "email",
		})
		return
	}

	if onCooldown, waitSec := h.checkOTPCooldown(ctx, "verify", email); onCooldown {
		c.JSON(http.StatusTooManyRequests, gin.H{
			"error":       fmt.Sprintf("Please wait %d seconds before requesting another code.", waitSec),
			"retry_after": waitSec,
		})
		return
	}

	code, err := generateSixDigitOTP()
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "Failed to generate verification code."})
		return
	}

	if err := h.saveOTP(ctx, "verify", email, code); err != nil {
		log.Printf("[auth-otp] failed to store verify OTP for %s: %v", email, err)
		c.JSON(http.StatusInternalServerError, gin.H{"error": "Failed to store verification code."})
		return
	}

	delivery := "log"
	if h.mailer != nil {
		delivered, sendErr := h.mailer.SendOTP(ctx, email, code, "verify")
		if sendErr != nil {
			log.Printf("[auth-otp] mailer failed for %s: %v", email, sendErr)
			c.JSON(http.StatusBadGateway, gin.H{"error": "Failed to deliver verification email. Please check email provider settings."})
			return
		}
		if delivered {
			delivery = "email"
		}
	}

	msg := "A 6-digit verification code has been sent to your email."
	if delivery == "log" {
		msg = "Verification code generated. Configure SMTP or RESEND_API_KEY on the server to send emails directly."
	}

	c.JSON(http.StatusOK, gin.H{
		"success":  true,
		"message":  msg,
		"delivery": delivery,
	})
}

// VerifyEmailOTP handles POST /api/auth/otp/verify.
func (h *Handler) VerifyEmailOTP(c *gin.Context) {
	ctx := c.Request.Context()

	var req otpVerifyRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "A 6-digit verification code is required."})
		return
	}

	email := h.resolveEmailFromRequestOrJWT(c, req.Email)
	if email == "" {
		c.JSON(http.StatusBadRequest, gin.H{"error": "Email address is required."})
		return
	}

	ok, errMsg := h.verifyAndConsumeOTP(ctx, "verify", email, req.Code)
	if !ok {
		c.JSON(http.StatusBadRequest, gin.H{"error": errMsg})
		return
	}

	if h.pool != nil {
		if _, err := h.pool.Exec(ctx, `UPDATE users SET email_verified = TRUE WHERE LOWER(email) = LOWER($1)`, email); err != nil {
			log.Printf("[auth-otp] failed to mark email_verified for %s: %v", email, err)
			c.JSON(http.StatusInternalServerError, gin.H{"error": "Failed to update verification status."})
			return
		}
	}

	c.JSON(http.StatusOK, gin.H{
		"success":        true,
		"email_verified": true,
		"message":        "Email verified successfully.",
	})
}

// RequestPasswordReset handles POST /api/auth/password/request-reset.
func (h *Handler) RequestPasswordReset(c *gin.Context) {
	ctx := c.Request.Context()

	var req passwordResetRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "Please enter a valid email address."})
		return
	}

	email := strings.TrimSpace(strings.ToLower(req.Email))
	genericResp := gin.H{
		"success": true,
		"message": "If an account exists for that email, a 6-digit reset code has been sent.",
	}

	if _, err := h.db.GetUserByEmail(ctx, email); err != nil {
		c.JSON(http.StatusOK, genericResp)
		return
	}

	if onCooldown, waitSec := h.checkOTPCooldown(ctx, "reset", email); onCooldown {
		c.JSON(http.StatusTooManyRequests, gin.H{
			"error":       fmt.Sprintf("Please wait %d seconds before requesting another reset code.", waitSec),
			"retry_after": waitSec,
		})
		return
	}

	code, err := generateSixDigitOTP()
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "Failed to generate reset code."})
		return
	}

	if err := h.saveOTP(ctx, "reset", email, code); err != nil {
		log.Printf("[auth-otp] failed to store reset OTP for %s: %v", email, err)
		c.JSON(http.StatusInternalServerError, gin.H{"error": "Failed to store reset code."})
		return
	}

	delivery := "log"
	if h.mailer != nil {
		delivered, sendErr := h.mailer.SendOTP(ctx, email, code, "reset")
		if sendErr != nil {
			log.Printf("[auth-otp] reset mailer failed for %s: %v", email, sendErr)
			c.JSON(http.StatusBadGateway, gin.H{"error": "Failed to deliver password reset email."})
			return
		}
		if delivered {
			delivery = "email"
		}
	}

	genericResp["delivery"] = delivery
	c.JSON(http.StatusOK, genericResp)
}

// ResetPasswordWithOTP handles POST /api/auth/password/reset.
func (h *Handler) ResetPasswordWithOTP(c *gin.Context) {
	ctx := c.Request.Context()

	var req passwordResetConfirmRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "Valid email, 6-digit code, and new password (at least 8 characters) are required."})
		return
	}

	email := strings.TrimSpace(strings.ToLower(req.Email))

	ok, errMsg := h.verifyAndConsumeOTP(ctx, "reset", email, req.Code)
	if !ok {
		c.JSON(http.StatusBadRequest, gin.H{"error": errMsg})
		return
	}

	hash, err := bcrypt.GenerateFromPassword([]byte(req.NewPassword), 10)
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "Failed to hash new password."})
		return
	}

	if h.pool != nil {
		tag, err := h.pool.Exec(ctx, `UPDATE users SET password_hash = $1, email_verified = TRUE WHERE LOWER(email) = LOWER($2)`, string(hash), email)
		if err != nil {
			log.Printf("[auth-otp] failed to reset password for %s: %v", email, err)
			c.JSON(http.StatusInternalServerError, gin.H{"error": "Failed to update password."})
			return
		}
		if tag.RowsAffected() == 0 {
			c.JSON(http.StatusNotFound, gin.H{"error": "Account not found."})
			return
		}
	}

	c.JSON(http.StatusOK, gin.H{
		"success": true,
		"message": "Password updated successfully. You can now sign in.",
	})
}
