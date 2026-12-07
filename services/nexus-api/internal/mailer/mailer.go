package mailer

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"html"
	"io"
	"log"
	"net/http"
	"net/smtp"
	"os"
	"strings"
	"time"
)

// Sender delivers transactional OTP emails via Resend API, SMTP, or safe log fallback.
type Sender struct {
	resendAPIKey string
	smtpHost     string
	smtpPort     string
	smtpUser     string
	smtpPass     string
	from         string
	httpClient   *http.Client
}

// NewFromEnv builds a Sender from environment variables.
func NewFromEnv() *Sender {
	port := strings.TrimSpace(os.Getenv("SMTP_PORT"))
	if port == "" {
		port = "587"
	}
	from := strings.TrimSpace(os.Getenv("SMTP_FROM"))
	if from == "" {
		if user := strings.TrimSpace(os.Getenv("SMTP_USER")); user != "" && strings.Contains(user, "@") {
			from = fmt.Sprintf("Nexus Chat <%s>", user)
		} else {
			from = "Nexus Chat <onboarding@resend.dev>"
		}
	}
	return &Sender{
		resendAPIKey: strings.TrimSpace(os.Getenv("RESEND_API_KEY")),
		smtpHost:     strings.TrimSpace(os.Getenv("SMTP_HOST")),
		smtpPort:     port,
		smtpUser:     strings.TrimSpace(os.Getenv("SMTP_USER")),
		smtpPass:     strings.TrimSpace(os.Getenv("SMTP_PASS")),
		from:         from,
		httpClient:   &http.Client{Timeout: 10 * time.Second},
	}
}

// SendOTP sends a 6-digit OTP email for purpose ("verify" or "reset").
// Returns delivered=true when sent via Resend/SMTP, or delivered=false when using log fallback.
func (s *Sender) SendOTP(ctx context.Context, toEmail, code, purpose string) (bool, error) {
	subject, headline, bodyText := buildOTPCopy(code, purpose)
	htmlBody := buildOTPHTML(headline, bodyText, code)
	plainBody := fmt.Sprintf("%s\n\nYour Nexus Chat verification code is: %s\n\nThis code expires in 10 minutes. If you didn't request this, you can safely ignore this email.\n", bodyText, code)

	if s.resendAPIKey != "" {
		if err := s.sendViaResend(ctx, toEmail, subject, htmlBody, plainBody); err != nil {
			return false, err
		}
		return true, nil
	}

	if s.smtpHost != "" && s.smtpUser != "" && s.smtpPass != "" {
		if err := s.sendViaSMTP(toEmail, subject, htmlBody); err != nil {
			return false, err
		}
		return true, nil
	}

	log.Printf("[mailer] SMTP/RESEND not configured; OTP for %s (%s): %s", toEmail, purpose, code)
	return false, nil
}

func buildOTPCopy(code, purpose string) (subject, headline, body string) {
	switch purpose {
	case "reset":
		return fmt.Sprintf("%s — Reset your Nexus Chat password", code),
			"Reset your password",
			"Use the 6-digit code below to reset your Nexus Chat password."
	default:
		return fmt.Sprintf("%s — Verify your Nexus Chat email", code),
			"Verify your email address",
			"Enter the 6-digit verification code below to confirm your Nexus Chat account."
	}
}

func buildOTPHTML(headline, bodyText, code string) string {
	return fmt.Sprintf(`<!doctype html>
<html>
<body style="margin:0;padding:32px 16px;background:#111317;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;color:#ededed;">
  <div style="max-width:460px;margin:0 auto;background:#1a1e24;border:1px solid #2f343d;border-radius:12px;padding:28px;">
    <div style="font-size:16px;font-weight:700;letter-spacing:-0.01em;margin-bottom:20px;color:#ffffff;">Nexus Chat</div>
    <h1 style="margin:0 0 8px;font-size:20px;font-weight:600;color:#ffffff;">%s</h1>
    <p style="margin:0 0 24px;font-size:14px;line-height:1.5;color:#9ca3af;">%s</p>
    <div style="background:#161a1d;border:1px solid #2f343d;border-radius:10px;padding:18px;text-align:center;margin-bottom:24px;">
      <span style="font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:32px;font-weight:700;letter-spacing:0.3em;color:#ffffff;">%s</span>
    </div>
    <p style="margin:0;font-size:12px;color:#6b7280;">This code expires in 10 minutes. If you did not request this, you can safely ignore this email.</p>
  </div>
</body>
</html>`, html.EscapeString(headline), html.EscapeString(bodyText), html.EscapeString(code))
}

func (s *Sender) sendViaResend(ctx context.Context, toEmail, subject, htmlBody, plainBody string) error {
	payload := map[string]any{
		"from":    s.from,
		"to":      []string{toEmail},
		"subject": subject,
		"html":    htmlBody,
		"text":    plainBody,
	}
	raw, err := json.Marshal(payload)
	if err != nil {
		return err
	}

	req, err := http.NewRequestWithContext(ctx, http.MethodPost, "https://api.resend.com/emails", bytes.NewReader(raw))
	if err != nil {
		return err
	}
	req.Header.Set("Authorization", "Bearer "+s.resendAPIKey)
	req.Header.Set("Content-Type", "application/json")

	resp, err := s.httpClient.Do(req)
	if err != nil {
		return fmt.Errorf("resend request failed: %w", err)
	}
	defer resp.Body.Close()

	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		respBody, _ := io.ReadAll(io.LimitReader(resp.Body, 512))
		return fmt.Errorf("resend API status %d: %s", resp.StatusCode, strings.TrimSpace(string(respBody)))
	}
	return nil
}

func (s *Sender) sendViaSMTP(toEmail, subject, htmlBody string) error {
	addr := fmt.Sprintf("%s:%s", s.smtpHost, s.smtpPort)
	auth := smtp.PlainAuth("", s.smtpUser, s.smtpPass, s.smtpHost)

	fromAddr := s.from
	if idx := strings.Index(fromAddr, "<"); idx != -1 {
		if end := strings.Index(fromAddr[idx:], ">"); end != -1 {
			fromAddr = fromAddr[idx+1 : idx+end]
		}
	}

	msg := strings.Join([]string{
		fmt.Sprintf("From: %s", s.from),
		fmt.Sprintf("To: %s", toEmail),
		fmt.Sprintf("Subject: %s", subject),
		"MIME-Version: 1.0",
		"Content-Type: text/html; charset=UTF-8",
		"",
		htmlBody,
	}, "\r\n")

	if err := smtp.SendMail(addr, auth, fromAddr, []string{toEmail}, []byte(msg)); err != nil {
		return fmt.Errorf("smtp send failed: %w", err)
	}
	return nil
}
