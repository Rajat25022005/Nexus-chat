package subscription

import (
	"errors"
	"fmt"
	"time"

	"nexus/services/nexus-billing/internal/domain"
)

var (
	ErrInvalidStateTransition = errors.New("invalid subscription state transition")
	ErrTerminalState          = errors.New("cannot transition out of terminal state")
)

const (
	GracePeriodDuration = 7 * 24 * time.Hour
)

type FSM struct{}

func NewFSM() *FSM {
	return &FSM{}
}

// Transition validates and applies a transition to the subscription.
// Enforces decoupled grace period handling:
// - When entering past_due: stamps past_due_since and grace_period_ends_at (NOW + 7d)
// - If already past_due: preserves existing grace_period_ends_at (prevents Stripe retry webhook reset)
// - When returning to active: resets past_due_since and grace_period_ends_at to nil
func (f *FSM) Transition(sub *domain.BillingSubscription, target domain.SubscriptionStatus, gatewayUpdatedAt time.Time) error {
	current := sub.Status

	if current == domain.SubscriptionStatusCanceled && target != domain.SubscriptionStatusCanceled {
		return fmt.Errorf("%w: cannot transition from canceled to %s", ErrTerminalState, target)
	}

	if current == domain.SubscriptionStatusIncompleteExpired && target != domain.SubscriptionStatusIncompleteExpired {
		return fmt.Errorf("%w: cannot transition from incomplete_expired to %s", ErrTerminalState, target)
	}

	valid := isValidTransition(current, target)
	if !valid {
		return fmt.Errorf("%w: %s -> %s", ErrInvalidStateTransition, current, target)
	}

	sub.Status = target
	sub.GatewayUpdatedAt = gatewayUpdatedAt
	sub.UpdatedAt = time.Now().UTC()

	switch target {
	case domain.SubscriptionStatusPastDue:
		// Only set grace period if transitioning into past_due for the first time
		if sub.PastDueSince == nil {
			t := gatewayUpdatedAt
			sub.PastDueSince = &t
			endsAt := t.Add(GracePeriodDuration)
			sub.GracePeriodEndsAt = &endsAt
		}
		// If already past_due, retain existing GracePeriodEndsAt intact!

	case domain.SubscriptionStatusActive:
		// Clears dunning timestamps
		sub.PastDueSince = nil
		sub.GracePeriodEndsAt = nil

	case domain.SubscriptionStatusCanceled:
		t := gatewayUpdatedAt
		sub.CanceledAt = &t
		sub.EndedAt = &t
		sub.PastDueSince = nil
		sub.GracePeriodEndsAt = nil

	case domain.SubscriptionStatusUnpaid:
		// Transitioned to unpaid after grace period expired
		sub.PastDueSince = nil
		sub.GracePeriodEndsAt = nil
	}

	return nil
}

func isValidTransition(from, to domain.SubscriptionStatus) bool {
	if from == to {
		return true // Idempotent no-op
	}

	switch from {
	case domain.SubscriptionStatusIncomplete:
		return to == domain.SubscriptionStatusActive ||
			to == domain.SubscriptionStatusIncompleteExpired ||
			to == domain.SubscriptionStatusTrialing

	case domain.SubscriptionStatusTrialing:
		return to == domain.SubscriptionStatusActive ||
			to == domain.SubscriptionStatusPastDue ||
			to == domain.SubscriptionStatusCanceled

	case domain.SubscriptionStatusActive:
		return to == domain.SubscriptionStatusPastDue ||
			to == domain.SubscriptionStatusCanceled ||
			to == domain.SubscriptionStatusTrialing

	case domain.SubscriptionStatusPastDue:
		return to == domain.SubscriptionStatusActive ||
			to == domain.SubscriptionStatusUnpaid ||
			to == domain.SubscriptionStatusCanceled

	case domain.SubscriptionStatusUnpaid:
		return to == domain.SubscriptionStatusActive ||
			to == domain.SubscriptionStatusCanceled

	case domain.SubscriptionStatusCanceled, domain.SubscriptionStatusIncompleteExpired:
		return false
	}

	return false
}

type QuotaDecision struct {
	Allowed       bool
	Reason        string
	PlanID        string
	QuotaLimit    int64
	QuotaUsed     int64
	IsGracePeriod bool
}

// EvaluateQuota determines whether an AI request or seat allocation should be permitted.
func EvaluateQuota(sub *domain.BillingSubscription, plan *domain.BillingPlan, tokensUsed int64, reqTokens int64, now time.Time) QuotaDecision {
	if sub == nil {
		limit := int64(10000)
		if plan != nil {
			limit = plan.IncludedAITokens
		}
		allowed := (tokensUsed + reqTokens) <= limit
		reason := "Free tier default quota"
		if !allowed {
			reason = "Free tier quota exceeded"
		}
		return QuotaDecision{
			Allowed:       allowed,
			Reason:        reason,
			PlanID:        "free",
			QuotaLimit:    limit,
			QuotaUsed:     tokensUsed,
			IsGracePeriod: false,
		}
	}

	if plan == nil {
		return QuotaDecision{
			Allowed:    tokensUsed+reqTokens <= 10000,
			Reason:     "No active plan, evaluated under Free tier limits",
			PlanID:     "free",
			QuotaLimit: 10000,
			QuotaUsed:  tokensUsed,
		}
	}

	switch sub.Status {
	case domain.SubscriptionStatusActive, domain.SubscriptionStatusTrialing:
		allowed := true
		reason := "Subscription is active"
		if tokensUsed+reqTokens > plan.IncludedAITokens {
			reason = "Included quota exceeded; metered overage will apply"
		}
		return QuotaDecision{
			Allowed:       allowed,
			Reason:        reason,
			PlanID:        plan.ID,
			QuotaLimit:    plan.IncludedAITokens,
			QuotaUsed:     tokensUsed,
			IsGracePeriod: false,
		}

	case domain.SubscriptionStatusPastDue:
		if sub.IsInGracePeriod(now) {
			// In 7-day grace period: allow access with overage ceiling (e.g. 1.2x included quota)
			graceCeiling := plan.IncludedAITokens + (plan.IncludedAITokens / 5) // +20% ceiling
			allowed := (tokensUsed + reqTokens) <= graceCeiling
			reason := "Account past due; operating within 7-day grace period"
			if !allowed {
				reason = "Account past due; grace period overage ceiling reached"
			}
			return QuotaDecision{
				Allowed:       allowed,
				Reason:        reason,
				PlanID:        plan.ID,
				QuotaLimit:    graceCeiling,
				QuotaUsed:     tokensUsed,
				IsGracePeriod: true,
			}
		}

		// Grace period expired: downgrade to Free limits
		freeLimit := int64(10000)
		allowed := tokensUsed+reqTokens <= freeLimit
		return QuotaDecision{
			Allowed:       allowed,
			Reason:        "Account past due and grace period expired; restricted to Free limits",
			PlanID:        plan.ID,
			QuotaLimit:    freeLimit,
			QuotaUsed:     tokensUsed,
			IsGracePeriod: false,
		}

	case domain.SubscriptionStatusUnpaid, domain.SubscriptionStatusCanceled, domain.SubscriptionStatusIncompleteExpired:
		freeLimit := int64(10000)
		allowed := tokensUsed+reqTokens <= freeLimit
		return QuotaDecision{
			Allowed:       allowed,
			Reason:        fmt.Sprintf("Subscription is %s; restricted to Free limits", sub.Status),
			PlanID:        "free",
			QuotaLimit:    freeLimit,
			QuotaUsed:     tokensUsed,
			IsGracePeriod: false,
		}

	default:
		return QuotaDecision{
			Allowed:       false,
			Reason:        fmt.Sprintf("Subscription status %s is not permitted to use paid quota", sub.Status),
			PlanID:        plan.ID,
			QuotaLimit:    0,
			QuotaUsed:     tokensUsed,
			IsGracePeriod: false,
		}
	}
}
