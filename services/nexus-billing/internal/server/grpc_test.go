package server

import (
	"context"
	"strings"
	"testing"
	"time"

	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"

	"nexus/services/nexus-billing/internal/domain"
	pb "nexus/services/nexus-billing/pkg/pb/billing"
)

func TestReportUsage_EmptyTenant(t *testing.T) {
	srv := NewBillingServer(nil, nil, nil, nil)
	req := &pb.ReportUsageRequest{
		TenantId: "",
		Tokens:   100,
	}

	_, err := srv.ReportUsage(context.Background(), req)
	if err == nil {
		t.Fatal("expected error for empty tenant_id, got nil")
	}

	st, ok := status.FromError(err)
	if !ok || st.Code() != codes.InvalidArgument {
		t.Errorf("expected InvalidArgument, got %v", err)
	}
}

func TestReportUsage_ZeroOrNegativeTokens(t *testing.T) {
	srv := NewBillingServer(nil, nil, nil, nil)
	req := &pb.ReportUsageRequest{
		TenantId: "tenant-123",
		Tokens:   0,
	}

	resp, err := srv.ReportUsage(context.Background(), req)
	if err != nil {
		t.Fatalf("unexpected error for 0 tokens: %v", err)
	}
	if !resp.Success {
		t.Errorf("expected success true, got false")
	}
}

func TestReportUsage_ValidUsageAccumulation(t *testing.T) {
	srv := NewBillingServer(nil, nil, nil, nil)
	req1 := &pb.ReportUsageRequest{
		TenantId: "tenant-accum",
		Tokens:   500,
	}
	resp1, err := srv.ReportUsage(context.Background(), req1)
	if err != nil || resp1.CurrentPeriodTokens != 500 {
		t.Fatalf("expected 500 tokens, got %v (err: %v)", resp1, err)
	}

	req2 := &pb.ReportUsageRequest{
		TenantId: "tenant-accum",
		Tokens:   750,
	}
	resp2, err := srv.ReportUsage(context.Background(), req2)
	if err != nil || resp2.CurrentPeriodTokens != 1250 {
		t.Fatalf("expected 1250 accumulated tokens, got %v (err: %v)", resp2, err)
	}
}

func TestCheckQuota_FreeTierAndLimits(t *testing.T) {
	srv := NewBillingServer(nil, nil, nil, nil)
	ctx := context.Background()

	// Initial check: 0 used, within 10,000 token Free limit
	resp, err := srv.CheckQuota(ctx, &pb.CheckQuotaRequest{
		TenantId:        "tenant-quota-free",
		Feature:         "ai_inference",
		RequestedAmount: 1000,
	})
	if err != nil {
		t.Fatalf("check quota failed: %v", err)
	}
	if !resp.Allowed {
		t.Errorf("expected allowed for free tier with 0 used")
	}

	// Consume 9500 tokens
	_, _ = srv.ReportUsage(ctx, &pb.ReportUsageRequest{
		TenantId: "tenant-quota-free",
		Tokens:   9500,
	})

	// Requesting 1000 more (9500 + 1000 = 10500 > 10000 free limit)
	resp2, err := srv.CheckQuota(ctx, &pb.CheckQuotaRequest{
		TenantId:        "tenant-quota-free",
		Feature:         "ai_inference",
		RequestedAmount: 1000,
	})
	if err != nil {
		t.Fatalf("check quota failed: %v", err)
	}
	if resp2.Allowed {
		t.Errorf("expected allowed=false when exceeding free tier limit")
	}
}

func TestCheckQuota_ProTierGracePeriod(t *testing.T) {
	srv := NewBillingServer(nil, nil, nil, nil)
	ctx := context.Background()

	pastDueSince := time.Now().Add(-2 * 24 * time.Hour)
	graceEnds := pastDueSince.Add(7 * 24 * time.Hour)

	srv.SetSubscription(&domain.BillingSubscription{
		ID:                "sub-pastdue",
		TenantID:          "tenant-pastdue",
		PlanID:            "pro",
		Status:            domain.SubscriptionStatusPastDue,
		PastDueSince:      &pastDueSince,
		GracePeriodEndsAt: &graceEnds,
	})

	resp, err := srv.CheckQuota(ctx, &pb.CheckQuotaRequest{
		TenantId:        "tenant-pastdue",
		Feature:         "ai_inference",
		RequestedAmount: 500,
	})
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if !resp.Allowed {
		t.Errorf("expected allowed during active grace period")
	}
	if !resp.IsGracePeriod {
		t.Errorf("expected is_grace_period=true")
	}
}

func TestGetTenantUsageAndCustomerBilling(t *testing.T) {
	srv := NewBillingServer(nil, nil, nil, nil)
	ctx := context.Background()

	now := time.Now().UTC()
	srv.SetSubscription(&domain.BillingSubscription{
		ID:                 "sub-pro-1",
		TenantID:           "tenant-pro-1",
		PlanID:             "pro",
		Status:             domain.SubscriptionStatusActive,
		CurrentPeriodStart: now,
		CurrentPeriodEnd:   now.AddDate(0, 1, 0),
	})

	// Add 550,000 tokens (50,000 over 500,000 included)
	_, _ = srv.ReportUsage(ctx, &pb.ReportUsageRequest{
		TenantId: "tenant-pro-1",
		Tokens:   550000,
	})

	usageResp, err := srv.GetTenantUsage(ctx, &pb.GetTenantUsageRequest{TenantId: "tenant-pro-1"})
	if err != nil {
		t.Fatalf("GetTenantUsage failed: %v", err)
	}
	if usageResp.TokensUsed != 550000 {
		t.Errorf("expected 550000 tokens used, got %d", usageResp.TokensUsed)
	}
	// Overage: 50,000 tokens / 1,000 * 2 cents = 100 cents ($1.00)
	if usageResp.EstimatedOverageCents != 100 {
		t.Errorf("expected 100 cents estimated overage, got %d", usageResp.EstimatedOverageCents)
	}

	custResp, err := srv.GetCustomerBilling(ctx, &pb.GetCustomerBillingRequest{TenantId: "tenant-pro-1"})
	if err != nil {
		t.Fatalf("GetCustomerBilling failed: %v", err)
	}
	if custResp.PlanId != "pro" || custResp.Status != "active" {
		t.Errorf("unexpected customer billing response: %+v", custResp)
	}
}

func TestCreateCheckoutSessionAndPortalSession(t *testing.T) {
	srv := NewBillingServer(nil, nil, nil, nil)
	ctx := context.Background()

	checkoutResp, err := srv.CreateCheckoutSession(ctx, &pb.CreateCheckoutSessionRequest{
		TenantId:       "tenant-checkout",
		PlanId:         "pro",
		UserEmail:      "user@test.com",
		IdempotencyKey: "idem_checkout_1",
	})
	if err != nil {
		t.Fatalf("CreateCheckoutSession failed: %v", err)
	}
	if !strings.HasPrefix(checkoutResp.CheckoutUrl, "https://checkout.stripe.com/pay/") {
		t.Errorf("unexpected checkout URL: %s", checkoutResp.CheckoutUrl)
	}

	portalResp, err := srv.CreatePortalSession(ctx, &pb.CreatePortalSessionRequest{
		TenantId:  "tenant-checkout",
		ReturnUrl: "https://app.nexus.chat/settings/billing",
	})
	if err != nil {
		t.Fatalf("CreatePortalSession failed: %v", err)
	}
	if !strings.HasPrefix(portalResp.PortalUrl, "https://billing.stripe.com/p/session/") {
		t.Errorf("unexpected portal URL: %s", portalResp.PortalUrl)
	}
}
