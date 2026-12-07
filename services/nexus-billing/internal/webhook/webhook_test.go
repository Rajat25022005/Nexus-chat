package webhook

import (
	"bytes"
	"context"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"nexus/services/nexus-billing/internal/domain"
	"nexus/services/nexus-billing/internal/ledger"
)

func TestWebhook_ValidSignatureAndIngestion(t *testing.T) {
	primarySecret := "whsec_test_secret_123"
	l := ledger.NewMemoryLedger()
	w := NewWebhookReceiver(primarySecret, "", l)

	payload := []byte(`{"id":"evt_001","type":"checkout.session.completed","data":{"object":{"client_reference_id":"tenant-abc"}}}`)
	now := time.Now().Unix()
	sigHeader := GenerateTestSignature(payload, primarySecret, now)

	req := httptest.NewRequest(http.MethodPost, "/v1/webhooks/stripe", bytes.NewReader(payload))
	req.Header.Set("Stripe-Signature", sigHeader)
	rr := httptest.NewRecorder()

	start := time.Now()
	w.ServeHTTP(rr, req)
	elapsed := time.Since(start)

	if rr.Code != http.StatusOK {
		t.Fatalf("expected 200 OK, got %d: %s", rr.Code, rr.Body.String())
	}
	if elapsed > 50*time.Millisecond {
		t.Logf("Warning: ingestion response took %v, benchmark target <50ms", elapsed)
	}

	// Wait briefly for background goroutine to execute
	time.Sleep(20 * time.Millisecond)

	sub := w.GetSubscription("tenant-abc")
	if sub == nil {
		t.Fatalf("expected tenant-abc subscription to be created and active")
	}
	if sub.Status != domain.SubscriptionStatusActive {
		t.Errorf("expected status active, got %s", sub.Status)
	}
}

func TestWebhook_PayloadTooLargeRejected(t *testing.T) {
	primarySecret := "whsec_test_secret_123"
	w := NewWebhookReceiver(primarySecret, "", nil)

	// Create oversized payload (> 1MB)
	largePayload := make([]byte, MaxPayloadSize+100)
	req := httptest.NewRequest(http.MethodPost, "/v1/webhooks/stripe", bytes.NewReader(largePayload))
	req.Header.Set("Stripe-Signature", "t=123,v1=fake")
	rr := httptest.NewRecorder()

	w.ServeHTTP(rr, req)

	if rr.Code != http.StatusRequestEntityTooLarge {
		t.Fatalf("expected 413 RequestEntityTooLarge, got %d", rr.Code)
	}
}

func TestWebhook_InvalidSignatureRejected(t *testing.T) {
	primarySecret := "whsec_test_secret_123"
	w := NewWebhookReceiver(primarySecret, "", nil)

	payload := []byte(`{"id":"evt_002","type":"invoice.payment_failed"}`)
	sigHeader := "t=12345678,v1=bad_signature_hash"

	req := httptest.NewRequest(http.MethodPost, "/v1/webhooks/stripe", bytes.NewReader(payload))
	req.Header.Set("Stripe-Signature", sigHeader)
	rr := httptest.NewRecorder()

	w.ServeHTTP(rr, req)

	if rr.Code != http.StatusUnauthorized {
		t.Fatalf("expected 401 Unauthorized, got %d", rr.Code)
	}
}

func TestWebhook_TimestampDriftRejected(t *testing.T) {
	primarySecret := "whsec_test_secret_123"
	w := NewWebhookReceiver(primarySecret, "", nil)

	payload := []byte(`{"id":"evt_003","type":"invoice.payment_failed"}`)
	staleTimestamp := time.Now().Unix() - 600 // 10 minutes ago (> 300s drift)
	sigHeader := GenerateTestSignature(payload, primarySecret, staleTimestamp)

	req := httptest.NewRequest(http.MethodPost, "/v1/webhooks/stripe", bytes.NewReader(payload))
	req.Header.Set("Stripe-Signature", sigHeader)
	rr := httptest.NewRecorder()

	w.ServeHTTP(rr, req)

	if rr.Code != http.StatusUnauthorized {
		t.Fatalf("expected 401 Unauthorized on stale timestamp, got %d", rr.Code)
	}
}

func TestWebhook_DualSecretRotationFallback(t *testing.T) {
	primarySecret := "whsec_new_rotated_secret"
	fallbackSecret := "whsec_old_active_secret"
	w := NewWebhookReceiver(primarySecret, fallbackSecret, nil)

	payload := []byte(`{"id":"evt_004","type":"customer.subscription.deleted"}`)
	now := time.Now().Unix()
	// Signed with OLD fallback secret during key rotation window
	sigHeader := GenerateTestSignature(payload, fallbackSecret, now)

	req := httptest.NewRequest(http.MethodPost, "/v1/webhooks/stripe", bytes.NewReader(payload))
	req.Header.Set("Stripe-Signature", sigHeader)
	rr := httptest.NewRecorder()

	w.ServeHTTP(rr, req)

	if rr.Code != http.StatusOK {
		t.Fatalf("expected fallback secret to pass verification with 200 OK, got %d", rr.Code)
	}
}

func TestWebhook_InvoicePaymentSucceededPostsLedger(t *testing.T) {
	primarySecret := "whsec_test"
	l := ledger.NewMemoryLedger()
	w := NewWebhookReceiver(primarySecret, "", l)

	sub := &domain.BillingSubscription{
		ID:         "sub-ten-1",
		TenantID:   "tenant-ten-1",
		CustomerID: "cus_123",
		Status:     domain.SubscriptionStatusActive,
	}
	w.RegisterSubscription(sub)

	payload := []byte(`{
		"id": "evt_inv_paid",
		"type": "invoice.payment_succeeded",
		"data": {
			"object": {
				"customer": "cus_123",
				"amount_paid": 2000
			}
		}
	}`)
	now := time.Now().Unix()
	sigHeader := GenerateTestSignature(payload, primarySecret, now)

	req := httptest.NewRequest(http.MethodPost, "/v1/webhooks/stripe", bytes.NewReader(payload))
	req.Header.Set("Stripe-Signature", sigHeader)
	rr := httptest.NewRecorder()

	w.ServeHTTP(rr, req)
	if rr.Code != http.StatusOK {
		t.Fatalf("expected 200 OK, got %d", rr.Code)
	}

	time.Sleep(30 * time.Millisecond)

	// Verify ledger journal was posted
	journals, err := l.GetTenantJournals(context.Background(), "tenant-ten-1")
	if err != nil || len(journals) == 0 {
		t.Fatalf("expected ledger journal to be recorded for invoice payment, got %d (err: %v)", len(journals), err)
	}

	revenue, _ := l.GetTenantBalance(context.Background(), "tenant-ten-1", "4000")
	if revenue != 2000 {
		t.Errorf("expected 2000 cents revenue recorded, got %d", revenue)
	}
}
