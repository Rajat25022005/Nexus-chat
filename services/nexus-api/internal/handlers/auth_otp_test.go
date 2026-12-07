package handlers

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/gin-gonic/gin"

	"nexus/nexus-api/internal/config"
	"nexus/nexus-api/internal/database"
)

func TestOTPVerificationAndPasswordReset(t *testing.T) {
	gin.SetMode(gin.TestMode)

	mockUser := database.User{
		Email:       "otpuser@example.com",
		DisplayName: "OTP User",
	}

	mockDB := &MockQuerier{
		GetUserByEmailFn: func(ctx context.Context, email string) (database.User, error) {
			if strings.EqualFold(email, mockUser.Email) {
				return mockUser, nil
			}
			return database.User{}, context.DeadlineExceeded
		},
	}

	h := New(mockDB, nil, nil, nil, &config.Config{JWTSecret: "test-secret"})
	router := gin.New()
	h.RegisterRoutes(router)

	t.Run("send and verify email OTP succeeds and rejects invalid code", func(t *testing.T) {
		req := httptest.NewRequest(http.MethodPost, "/api/auth/otp/send", strings.NewReader(`{"email":"otpuser@example.com"}`))
		req.Header.Set("Content-Type", "application/json")
		w := httptest.NewRecorder()
		router.ServeHTTP(w, req)

		if w.Code != http.StatusOK {
			t.Fatalf("expected 200 for otp/send, got %d: %s", w.Code, w.Body.String())
		}

		// Store a known test code so we can test verify deterministically
		if err := h.saveOTP(context.Background(), "verify", "otpuser@example.com", "654321"); err != nil {
			t.Fatalf("saveOTP failed: %v", err)
		}

		// Wrong code should fail with 400
		badReq := httptest.NewRequest(http.MethodPost, "/api/auth/otp/verify", strings.NewReader(`{"email":"otpuser@example.com","code":"000000"}`))
		badReq.Header.Set("Content-Type", "application/json")
		badW := httptest.NewRecorder()
		router.ServeHTTP(badW, badReq)
		if badW.Code != http.StatusBadRequest {
			t.Fatalf("expected 400 for wrong OTP, got %d: %s", badW.Code, badW.Body.String())
		}

		// Correct code should succeed
		goodReq := httptest.NewRequest(http.MethodPost, "/api/auth/otp/verify", strings.NewReader(`{"email":"otpuser@example.com","code":"654321"}`))
		goodReq.Header.Set("Content-Type", "application/json")
		goodW := httptest.NewRecorder()
		router.ServeHTTP(goodW, goodReq)
		if goodW.Code != http.StatusOK {
			t.Fatalf("expected 200 for valid OTP, got %d: %s", goodW.Code, goodW.Body.String())
		}

		var resp map[string]any
		_ = json.Unmarshal(goodW.Body.Bytes(), &resp)
		if resp["email_verified"] != true {
			t.Fatalf("expected email_verified=true, got %v", resp)
		}
	})

	t.Run("password reset with OTP succeeds and rejects reused code", func(t *testing.T) {
		req := httptest.NewRequest(http.MethodPost, "/api/auth/password/request-reset", strings.NewReader(`{"email":"otpuser@example.com"}`))
		req.Header.Set("Content-Type", "application/json")
		w := httptest.NewRecorder()
		router.ServeHTTP(w, req)
		if w.Code != http.StatusOK {
			t.Fatalf("expected 200 for request-reset, got %d: %s", w.Code, w.Body.String())
		}

		if err := h.saveOTP(context.Background(), "reset", "otpuser@example.com", "987654"); err != nil {
			t.Fatalf("saveOTP failed: %v", err)
		}

		resetReq := httptest.NewRequest(http.MethodPost, "/api/auth/password/reset", strings.NewReader(`{"email":"otpuser@example.com","code":"987654","new_password":"NewPassword@123"}`))
		resetReq.Header.Set("Content-Type", "application/json")
		resetW := httptest.NewRecorder()
		router.ServeHTTP(resetW, resetReq)
		if resetW.Code != http.StatusOK {
			t.Fatalf("expected 200 for password reset, got %d: %s", resetW.Code, resetW.Body.String())
		}

		// Reusing consumed OTP must fail
		replayReq := httptest.NewRequest(http.MethodPost, "/api/auth/password/reset", strings.NewReader(`{"email":"otpuser@example.com","code":"987654","new_password":"NewPassword@123"}`))
		replayReq.Header.Set("Content-Type", "application/json")
		replayW := httptest.NewRecorder()
		router.ServeHTTP(replayW, replayReq)
		if replayW.Code != http.StatusBadRequest {
			t.Fatalf("expected 400 for replayed OTP, got %d: %s", replayW.Code, replayW.Body.String())
		}
	})
}
