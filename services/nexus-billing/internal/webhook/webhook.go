package webhook

import (
	"context"
	"crypto/hmac"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/google/uuid"

	"nexus/services/nexus-billing/internal/domain"
	"nexus/services/nexus-billing/internal/ledger"
	"nexus/services/nexus-billing/internal/subscription"
)

var (
	ErrPayloadTooLarge   = errors.New("webhook payload exceeds maximum limit of 1MB")
	ErrMissingSignature  = errors.New("missing stripe-signature header")
	ErrInvalidSignature  = errors.New("invalid webhook signature")
	ErrTimestampDrift    = errors.New("webhook timestamp outside acceptable tolerance (300s)")
)

const (
	MaxPayloadSize = 1024 * 1024 // 1 MB buffer limit
	TimestampDrift = 300          // 300 seconds tolerance
)

type WebhookReceiver struct {
	mu            sync.Mutex
	primarySecret string
	fallbackSecret string
	inbox         map[string]*domain.WebhookInboxEvent // gatewayEventID -> event
	dlq           []domain.WebhookDLQEvent
	fsm           *subscription.FSM
	ledger        ledger.LedgerService
	subscriptions map[string]*domain.BillingSubscription // tenantID -> sub
}

func NewWebhookReceiver(primarySecret, fallbackSecret string, ledgerSvc ledger.LedgerService) *WebhookReceiver {
	return &WebhookReceiver{
		primarySecret:  primarySecret,
		fallbackSecret: fallbackSecret,
		inbox:          make(map[string]*domain.WebhookInboxEvent),
		dlq:            make([]domain.WebhookDLQEvent, 0),
		fsm:            subscription.NewFSM(),
		ledger:         ledgerSvc,
		subscriptions:  make(map[string]*domain.BillingSubscription),
	}
}

func (w *WebhookReceiver) RegisterSubscription(sub *domain.BillingSubscription) {
	w.mu.Lock()
	defer w.mu.Unlock()
	w.subscriptions[sub.TenantID] = sub
}

func (w *WebhookReceiver) GetSubscription(tenantID string) *domain.BillingSubscription {
	w.mu.Lock()
	defer w.mu.Unlock()
	return w.subscriptions[tenantID]
}

// IngestRawBody verifies signature and stores event in inbox within 50ms.
// Returns (event, isNew, error). If isNew is false, the event was already ingested.
func (w *WebhookReceiver) IngestRawBody(bodyReader io.Reader, signatureHeader string) (*domain.WebhookInboxEvent, bool, error) {
	limitedReader := io.LimitReader(bodyReader, MaxPayloadSize+1)
	payload, err := io.ReadAll(limitedReader)
	if err != nil {
		return nil, false, fmt.Errorf("failed to read payload: %w", err)
	}

	if len(payload) > MaxPayloadSize {
		return nil, false, ErrPayloadTooLarge
	}

	if signatureHeader == "" {
		return nil, false, ErrMissingSignature
	}

	// Verify HMAC-SHA256 with dual-secret fallback
	valid := verifyStripeSignature(payload, signatureHeader, w.primarySecret)
	if !valid && w.fallbackSecret != "" {
		valid = verifyStripeSignature(payload, signatureHeader, w.fallbackSecret)
	}
	if !valid {
		return nil, false, ErrInvalidSignature
	}

	var parsed struct {
		ID   string `json:"id"`
		Type string `json:"type"`
	}
	if err := json.Unmarshal(payload, &parsed); err != nil {
		return nil, false, fmt.Errorf("malformed JSON payload: %w", err)
	}

	w.mu.Lock()
	defer w.mu.Unlock()

	// Idempotent deduplication: ON CONFLICT DO NOTHING
	if existing, exists := w.inbox[parsed.ID]; exists {
		return existing, false, nil
	}

	event := &domain.WebhookInboxEvent{
		ID:             uuid.New().String(),
		Gateway:        "stripe",
		GatewayEventID: parsed.ID,
		EventType:      parsed.Type,
		Payload:        json.RawMessage(payload),
		Status:         "pending",
		RetryCount:     0,
		CreatedAt:      time.Now().UTC(),
	}

	w.inbox[parsed.ID] = event
	return event, true, nil
}

// ProcessEvent dispatches the webhook event to update the FSM, ledger, etc.
func (w *WebhookReceiver) ProcessEvent(ctx context.Context, event *domain.WebhookInboxEvent) error {
	w.mu.Lock()
	defer w.mu.Unlock()

	if event.Status == "completed" || event.Status == "processing" {
		return nil // Deduplicated: already processed or currently processing
	}
	event.Status = "processing"

	now := time.Now().UTC()

	var payloadMap map[string]interface{}
	if err := json.Unmarshal(event.Payload, &payloadMap); err != nil {
		return w.routeToDLQ(event, fmt.Sprintf("invalid payload: %v", err))
	}

	dataObj, _ := payloadMap["data"].(map[string]interface{})
	obj, _ := dataObj["object"].(map[string]interface{})

	switch event.EventType {
	case "checkout.session.completed":
		tenantID, _ := obj["client_reference_id"].(string)
		if tenantID == "" {
			metadata, _ := obj["metadata"].(map[string]interface{})
			tenantID, _ = metadata["tenant_id"].(string)
		}
		if tenantID != "" {
			sub, exists := w.subscriptions[tenantID]
			if !exists {
				sub = &domain.BillingSubscription{
					ID:                 uuid.New().String(),
					TenantID:           tenantID,
					PlanID:             "pro",
					Status:             domain.SubscriptionStatusActive,
					CurrentPeriodStart: now,
					CurrentPeriodEnd:   now.AddDate(0, 1, 0),
					CreatedAt:          now,
				}
				w.subscriptions[tenantID] = sub
			} else {
				_ = w.fsm.Transition(sub, domain.SubscriptionStatusActive, now)
			}
		}

	case "invoice.payment_succeeded":
		customerID, _ := obj["customer"].(string)
		amountPaid, _ := obj["amount_paid"].(float64)
		amountPaidCents := int64(amountPaid)

		// Find matching tenant
		for _, sub := range w.subscriptions {
			if sub.CustomerID == customerID || customerID != "" {
				_ = w.fsm.Transition(sub, domain.SubscriptionStatusActive, now)

				// Record double-entry ledger journal
				if amountPaidCents > 0 && w.ledger != nil {
					feeCents := int64(float64(amountPaidCents)*0.029) + 30 // 2.9% + 30c
					clearingCents := amountPaidCents - feeCents
					postings := []domain.LedgerPosting{
						{AccountID: "1000", Direction: domain.PostingDirectionDebit, AmountCents: clearingCents},
						{AccountID: "5000", Direction: domain.PostingDirectionDebit, AmountCents: feeCents},
						{AccountID: "4000", Direction: domain.PostingDirectionCredit, AmountCents: amountPaidCents},
					}
					_, _ = w.ledger.RecordJournal(ctx, sub.TenantID, "invoice", event.GatewayEventID, "Invoice Payment Succeeded", postings)
				}
				break
			}
		}

	case "invoice.payment_failed":
		customerID, _ := obj["customer"].(string)
		for _, sub := range w.subscriptions {
			if customerID == "" || sub.CustomerID == customerID {
				_ = w.fsm.Transition(sub, domain.SubscriptionStatusPastDue, now)
				break
			}
		}

	case "customer.subscription.deleted":
		customerID, _ := obj["customer"].(string)
		for _, sub := range w.subscriptions {
			if customerID == "" || sub.CustomerID == customerID {
				_ = w.fsm.Transition(sub, domain.SubscriptionStatusCanceled, now)
				break
			}
		}
	}

	event.Status = "completed"
	processedTime := now
	event.ProcessedAt = &processedTime
	return nil
}

func (w *WebhookReceiver) routeToDLQ(event *domain.WebhookInboxEvent, reason string) error {
	dlqEntry := domain.WebhookDLQEvent{
		ID:             uuid.New().String(),
		InboxID:        &event.ID,
		GatewayEventID: event.GatewayEventID,
		EventType:      event.EventType,
		Payload:        event.Payload,
		FinalError:     reason,
		FailedAt:       time.Now().UTC(),
	}
	w.dlq = append(w.dlq, dlqEntry)
	event.Status = "dlq"
	return errors.New(reason)
}

// ServeHTTP implements the HTTP handler for /v1/webhooks/stripe
func (w *WebhookReceiver) ServeHTTP(rw http.ResponseWriter, req *http.Request) {
	if req.Method != http.MethodPost {
		http.Error(rw, "Method Not Allowed", http.StatusMethodNotAllowed)
		return
	}

	sigHeader := req.Header.Get("Stripe-Signature")
	event, isNew, err := w.IngestRawBody(req.Body, sigHeader)
	if err != nil {
		if errors.Is(err, ErrPayloadTooLarge) {
			http.Error(rw, "Payload Too Large", http.StatusRequestEntityTooLarge)
			return
		}
		if errors.Is(err, ErrInvalidSignature) || errors.Is(err, ErrMissingSignature) {
			http.Error(rw, "Unauthorized: invalid signature", http.StatusUnauthorized)
			return
		}
		http.Error(rw, fmt.Sprintf("Bad Request: %v", err), http.StatusBadRequest)
		return
	}

	// Trigger async processing only if this is a fresh new event (idempotency guard)
	if isNew {
		go func() {
			_ = w.ProcessEvent(context.Background(), event)
		}()
	}

	rw.Header().Set("Content-Type", "application/json")
	rw.WriteHeader(http.StatusOK)
	_, _ = rw.Write([]byte(`{"received":true}`))
}

func verifyStripeSignature(payload []byte, header, secret string) bool {
	if secret == "" {
		return false
	}

	parts := strings.Split(header, ",")
	var timestampStr string
	var signatures []string

	for _, part := range parts {
		kv := strings.SplitN(strings.TrimSpace(part), "=", 2)
		if len(kv) == 2 {
			if kv[0] == "t" {
				timestampStr = kv[1]
			} else if kv[0] == "v1" {
				signatures = append(signatures, kv[1])
			}
		}
	}

	if timestampStr == "" || len(signatures) == 0 {
		return false
	}

	ts, err := strconv.ParseInt(timestampStr, 10, 64)
	if err != nil {
		return false
	}

	// Enforce 300s timestamp tolerance
	now := time.Now().Unix()
	if now-ts > TimestampDrift || ts-now > TimestampDrift {
		return false
	}

	// Compute HMAC-SHA256(secret, timestamp + "." + payload)
	mac := hmac.New(sha256.New, []byte(secret))
	mac.Write([]byte(timestampStr))
	mac.Write([]byte("."))
	mac.Write(payload)
	expectedSig := hex.EncodeToString(mac.Sum(nil))

	for _, sig := range signatures {
		if hmac.Equal([]byte(sig), []byte(expectedSig)) {
			return true
		}
	}

	return false
}

// GenerateTestSignature creates a valid Stripe-Signature header for testing
func GenerateTestSignature(payload []byte, secret string, timestamp int64) string {
	mac := hmac.New(sha256.New, []byte(secret))
	mac.Write([]byte(fmt.Sprintf("%d", timestamp)))
	mac.Write([]byte("."))
	mac.Write(payload)
	sig := hex.EncodeToString(mac.Sum(nil))
	return fmt.Sprintf("t=%d,v1=%s", timestamp, sig)
}
