package domain

import (
	"encoding/json"
	"time"
)

type SubscriptionStatus string

const (
	SubscriptionStatusIncomplete        SubscriptionStatus = "incomplete"
	SubscriptionStatusIncompleteExpired SubscriptionStatus = "incomplete_expired"
	SubscriptionStatusTrialing          SubscriptionStatus = "trialing"
	SubscriptionStatusActive            SubscriptionStatus = "active"
	SubscriptionStatusPastDue           SubscriptionStatus = "past_due"
	SubscriptionStatusCanceled          SubscriptionStatus = "canceled"
	SubscriptionStatusUnpaid            SubscriptionStatus = "unpaid"
)

type InvoiceStatus string

const (
	InvoiceStatusDraft         InvoiceStatus = "draft"
	InvoiceStatusOpen          InvoiceStatus = "open"
	InvoiceStatusPaid          InvoiceStatus = "paid"
	InvoiceStatusUncollectible InvoiceStatus = "uncollectible"
	InvoiceStatusVoid          InvoiceStatus = "void"
)

type IdempotencyStatus string

const (
	IdempotencyStatusProcessing IdempotencyStatus = "processing"
	IdempotencyStatusCompleted  IdempotencyStatus = "completed"
	IdempotencyStatusFailed     IdempotencyStatus = "failed"
)

type AccountType string

const (
	AccountTypeAsset     AccountType = "asset"
	AccountTypeLiability AccountType = "liability"
	AccountTypeEquity    AccountType = "equity"
	AccountTypeRevenue   AccountType = "revenue"
	AccountTypeExpense   AccountType = "expense"
)

type PostingDirection string

const (
	PostingDirectionDebit  PostingDirection = "debit"
	PostingDirectionCredit PostingDirection = "credit"
)

type BillingCustomer struct {
	ID                     string    `json:"id"`
	TenantID               string    `json:"tenant_id"`
	GatewayCustomerID      string    `json:"gateway_customer_id"`
	Currency               string    `json:"currency"`
	Email                  string    `json:"email"`
	DefaultPaymentMethodID string    `json:"default_payment_method_id,omitempty"`
	CreatedAt              time.Time `json:"created_at"`
	UpdatedAt              time.Time `json:"updated_at"`
}

type BillingPlan struct {
	ID                       string    `json:"id"`
	Name                     string    `json:"name"`
	Description              string    `json:"description"`
	GatewayPriceID           string    `json:"gateway_price_id"`
	AmountCents              int64     `json:"amount_cents"`
	Currency                 string    `json:"currency"`
	BillingInterval          string    `json:"billing_interval"`
	SeatLimit                int       `json:"seat_limit"`
	IncludedAITokens         int64     `json:"included_ai_tokens"`
	TokenOverageRateCents1K  int64     `json:"token_overage_rate_cents_per_1k"`
	IsActive                 bool      `json:"is_active"`
	CreatedAt                time.Time `json:"created_at"`
	UpdatedAt                time.Time `json:"updated_at"`
}

type BillingSubscription struct {
	ID                    string             `json:"id"`
	TenantID              string             `json:"tenant_id"`
	CustomerID            string             `json:"customer_id"`
	PlanID                string             `json:"plan_id"`
	GatewaySubscriptionID string             `json:"gateway_subscription_id"`
	Status                SubscriptionStatus `json:"status"`
	CurrentPeriodStart    time.Time          `json:"current_period_start"`
	CurrentPeriodEnd      time.Time          `json:"current_period_end"`
	CancelAtPeriodEnd     bool               `json:"cancel_at_period_end"`
	CanceledAt            *time.Time         `json:"canceled_at,omitempty"`
	EndedAt               *time.Time         `json:"ended_at,omitempty"`
	TrialStart            *time.Time         `json:"trial_start,omitempty"`
	TrialEnd              *time.Time         `json:"trial_end,omitempty"`
	PastDueSince          *time.Time         `json:"past_due_since,omitempty"`
	GracePeriodEndsAt     *time.Time         `json:"grace_period_ends_at,omitempty"`
	GatewayUpdatedAt      time.Time          `json:"gateway_updated_at"`
	CreatedAt             time.Time          `json:"created_at"`
	UpdatedAt             time.Time          `json:"updated_at"`
}

func (s *BillingSubscription) IsInGracePeriod(now time.Time) bool {
	if s.Status == SubscriptionStatusPastDue && s.GracePeriodEndsAt != nil {
		return now.Before(*s.GracePeriodEndsAt) || now.Equal(*s.GracePeriodEndsAt)
	}
	return false
}

type IdempotencyKey struct {
	ID             string            `json:"id"`
	TenantID       string            `json:"tenant_id"`
	IdempotencyKey string            `json:"idempotency_key"`
	RequestPath    string            `json:"request_path"`
	RequestMethod  string            `json:"request_method"`
	RequestHash    string            `json:"request_hash"`
	Status         IdempotencyStatus `json:"status"`
	ResponseCode   int               `json:"response_code,omitempty"`
	ResponseBody   json.RawMessage   `json:"response_body,omitempty"`
	LockedAt       time.Time         `json:"locked_at"`
	CompletedAt    *time.Time        `json:"completed_at,omitempty"`
	ExpiresAt      time.Time         `json:"expires_at"`
}

type WebhookInboxEvent struct {
	ID             string          `json:"id"`
	Gateway        string          `json:"gateway"`
	GatewayEventID string          `json:"gateway_event_id"`
	EventType      string          `json:"event_type"`
	Payload        json.RawMessage `json:"payload"`
	Status         string          `json:"status"`
	RetryCount     int             `json:"retry_count"`
	LastError      string          `json:"last_error,omitempty"`
	NextRetryAt    *time.Time      `json:"next_retry_at,omitempty"`
	ProcessedAt    *time.Time      `json:"processed_at,omitempty"`
	CreatedAt      time.Time       `json:"created_at"`
}

type WebhookDLQEvent struct {
	ID             string          `json:"id"`
	InboxID        *string         `json:"inbox_id,omitempty"`
	GatewayEventID string          `json:"gateway_event_id"`
	EventType      string          `json:"event_type"`
	Payload        json.RawMessage `json:"payload"`
	FinalError     string          `json:"final_error"`
	StackTrace     string          `json:"stack_trace,omitempty"`
	FailedAt       time.Time       `json:"failed_at"`
	ResolvedAt     *time.Time      `json:"resolved_at,omitempty"`
	ResolvedBy     string          `json:"resolved_by,omitempty"`
}

// Accounting Ledger Models
type LedgerAccount struct {
	ID          string      `json:"id"`
	Name        string      `json:"name"`
	AccountType AccountType `json:"account_type"`
	Currency    string      `json:"currency"`
	IsActive    bool        `json:"is_active"`
	CreatedAt   time.Time   `json:"created_at"`
}

type LedgerJournal struct {
	ID            string          `json:"id"`
	TenantID      string          `json:"tenant_id"`
	ReferenceType string          `json:"reference_type"`
	ReferenceID   string          `json:"reference_id"`
	Description   string          `json:"description"`
	PreviousHash  string          `json:"previous_hash"`
	EntryHash     string          `json:"entry_hash"`
	PostedAt      time.Time       `json:"posted_at"`
	Postings      []LedgerPosting `json:"postings"`
}

type LedgerPosting struct {
	ID          string           `json:"id"`
	JournalID   string           `json:"journal_id"`
	AccountID   string           `json:"account_id"`
	Direction   PostingDirection `json:"direction"`
	AmountCents int64            `json:"amount_cents"`
	Currency    string           `json:"currency"`
	CreatedAt   time.Time        `json:"created_at"`
}
