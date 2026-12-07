package gateway

import (
	"context"
	"fmt"
	"sync"
	"time"

	"github.com/google/uuid"
)

type MockGatewayProvider struct {
	mu            sync.RWMutex
	customers     map[string]*GatewayCustomer
	subscriptions map[string]*GatewaySubscription
	ShouldFail    bool
}

func NewMockGatewayProvider() *MockGatewayProvider {
	return &MockGatewayProvider{
		customers:     make(map[string]*GatewayCustomer),
		subscriptions: make(map[string]*GatewaySubscription),
	}
}

func (m *MockGatewayProvider) CreateCheckoutSession(ctx context.Context, params CheckoutSessionParams) (*CheckoutSessionResult, error) {
	m.mu.Lock()
	defer m.mu.Unlock()

	if m.ShouldFail {
		return nil, fmt.Errorf("mock gateway simulated failure")
	}

	sessionID := fmt.Sprintf("cs_test_%s", uuid.New().String()[:8])
	checkoutURL := fmt.Sprintf("https://checkout.stripe.com/pay/%s", sessionID)

	return &CheckoutSessionResult{
		SessionID:   sessionID,
		CheckoutURL: checkoutURL,
	}, nil
}

func (m *MockGatewayProvider) CreatePortalSession(ctx context.Context, params PortalSessionParams) (*PortalSessionResult, error) {
	m.mu.Lock()
	defer m.mu.Unlock()

	if m.ShouldFail {
		return nil, fmt.Errorf("mock gateway simulated failure")
	}

	portalURL := fmt.Sprintf("https://billing.stripe.com/p/session/test_%s", uuid.New().String()[:8])
	return &PortalSessionResult{
		PortalURL: portalURL,
	}, nil
}

func (m *MockGatewayProvider) GetCustomer(ctx context.Context, customerID string) (*GatewayCustomer, error) {
	m.mu.RLock()
	defer m.mu.RUnlock()

	cust, ok := m.customers[customerID]
	if !ok {
		// Return synthetic customer for mock tests
		return &GatewayCustomer{
			ID:       customerID,
			Email:    "test@example.com",
			Currency: "USD",
		}, nil
	}
	return cust, nil
}

func (m *MockGatewayProvider) GetSubscription(ctx context.Context, subscriptionID string) (*GatewaySubscription, error) {
	m.mu.RLock()
	defer m.mu.RUnlock()

	sub, ok := m.subscriptions[subscriptionID]
	if !ok {
		now := time.Now().UTC()
		return &GatewaySubscription{
			ID:                 subscriptionID,
			CustomerID:         "cus_mock",
			PlanID:             "pro",
			Status:             "active",
			CurrentPeriodStart: now,
			CurrentPeriodEnd:   now.AddDate(0, 1, 0),
		}, nil
	}
	return sub, nil
}
