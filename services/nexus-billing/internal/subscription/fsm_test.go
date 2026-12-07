package subscription

import (
	"errors"
	"testing"
	"time"

	"nexus/services/nexus-billing/internal/domain"
)

func TestFSM_DecoupledGracePeriodHandling(t *testing.T) {
	fsm := NewFSM()
	now := time.Now().UTC()

	sub := &domain.BillingSubscription{
		ID:                 "sub-123",
		TenantID:           "tenant-1",
		PlanID:             "pro",
		Status:             domain.SubscriptionStatusActive,
		CurrentPeriodStart: now.AddDate(0, -1, 0),
		CurrentPeriodEnd:   now,
	}

	// 1. Transition into past_due (first failure)
	t1 := now
	err := fsm.Transition(sub, domain.SubscriptionStatusPastDue, t1)
	if err != nil {
		t.Fatalf("transition to past_due failed: %v", err)
	}

	if sub.PastDueSince == nil || !sub.PastDueSince.Equal(t1) {
		t.Errorf("expected PastDueSince=%v, got %v", t1, sub.PastDueSince)
	}
	expectedGraceEnd := t1.Add(7 * 24 * time.Hour)
	if sub.GracePeriodEndsAt == nil || !sub.GracePeriodEndsAt.Equal(expectedGraceEnd) {
		t.Errorf("expected GracePeriodEndsAt=%v, got %v", expectedGraceEnd, sub.GracePeriodEndsAt)
	}

	// 2. Stripe Smart Retry 3 days later (updates gateway_updated_at)
	t2 := t1.Add(3 * 24 * time.Hour)
	err = fsm.Transition(sub, domain.SubscriptionStatusPastDue, t2)
	if err != nil {
		t.Fatalf("repeated past_due transition failed: %v", err)
	}

	// CRITICAL TEST: GracePeriodEndsAt MUST NOT be pushed forward
	if !sub.GracePeriodEndsAt.Equal(expectedGraceEnd) {
		t.Fatalf("VULNERABILITY DETECTED: GracePeriodEndsAt was pushed forward! Expected %v, got %v", expectedGraceEnd, sub.GracePeriodEndsAt)
	}

	// 3. Payment succeeded: transitions back to active
	t3 := t1.Add(4 * 24 * time.Hour)
	err = fsm.Transition(sub, domain.SubscriptionStatusActive, t3)
	if err != nil {
		t.Fatalf("transition back to active failed: %v", err)
	}

	if sub.PastDueSince != nil {
		t.Errorf("expected PastDueSince=nil, got %v", sub.PastDueSince)
	}
	if sub.GracePeriodEndsAt != nil {
		t.Errorf("expected GracePeriodEndsAt=nil, got %v", sub.GracePeriodEndsAt)
	}
}

func TestFSM_TerminalStateCanceled(t *testing.T) {
	fsm := NewFSM()
	now := time.Now().UTC()

	sub := &domain.BillingSubscription{
		ID:     "sub-term",
		Status: domain.SubscriptionStatusCanceled,
	}

	err := fsm.Transition(sub, domain.SubscriptionStatusActive, now)
	if !errors.Is(err, ErrTerminalState) {
		t.Fatalf("expected ErrTerminalState when leaving canceled, got: %v", err)
	}
}

func TestEvaluateQuota_GracePeriodAndExpiration(t *testing.T) {
	now := time.Now().UTC()
	plan := &domain.BillingPlan{
		ID:               "pro",
		IncludedAITokens: 500000,
	}

	pastDueSince := now.Add(-3 * 24 * time.Hour)
	graceEndsAt := pastDueSince.Add(7 * 24 * time.Hour) // 4 days remaining in grace period

	sub := &domain.BillingSubscription{
		ID:                "sub-grace",
		Status:            domain.SubscriptionStatusPastDue,
		PastDueSince:      &pastDueSince,
		GracePeriodEndsAt: &graceEndsAt,
	}

	// Day 3 of grace period: within ceiling (500k + 20% = 600k)
	dec := EvaluateQuota(sub, plan, 200000, 1000, now)
	if !dec.Allowed {
		t.Errorf("expected access allowed during active grace period")
	}
	if !dec.IsGracePeriod {
		t.Errorf("expected IsGracePeriod=true")
	}

	// Day 8 (after grace period ends)
	futureNow := now.Add(5 * 24 * time.Hour) // now is 8 days after pastDueSince
	decExpired := EvaluateQuota(sub, plan, 20000, 1000, futureNow)
	if decExpired.Allowed {
		t.Errorf("expected access denied after grace period expiration with usage over free tier limit")
	}
	if decExpired.IsGracePeriod {
		t.Errorf("expected IsGracePeriod=false after expiration")
	}
}
