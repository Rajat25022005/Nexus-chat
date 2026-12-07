package gateway

import (
	"context"
	"time"
)

type CheckoutSessionParams struct {
	TenantID       string
	UserID         string
	UserEmail      string
	PlanID         string
	SuccessURL     string
	CancelURL      string
	IdempotencyKey string
}

type CheckoutSessionResult struct {
	SessionID   string
	CheckoutURL string
}

type PortalSessionParams struct {
	TenantID  string
	ReturnURL string
}

type PortalSessionResult struct {
	PortalURL string
}

type GatewayCustomer struct {
	ID                     string
	Email                  string
	Currency               string
	DefaultPaymentMethodID string
}

type GatewaySubscription struct {
	ID                 string
	CustomerID         string
	PlanID             string
	Status             string
	CurrentPeriodStart time.Time
	CurrentPeriodEnd   time.Time
	CancelAtPeriodEnd  bool
}

type PaymentGatewayProvider interface {
	CreateCheckoutSession(ctx context.Context, params CheckoutSessionParams) (*CheckoutSessionResult, error)
	CreatePortalSession(ctx context.Context, params PortalSessionParams) (*PortalSessionResult, error)
	GetCustomer(ctx context.Context, customerID string) (*GatewayCustomer, error)
	GetSubscription(ctx context.Context, subscriptionID string) (*GatewaySubscription, error)
}
