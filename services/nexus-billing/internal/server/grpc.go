package server

import (
	"context"
	"fmt"
	"log"
	"sync"
	"time"

	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"

	"nexus/services/nexus-billing/internal/domain"
	"nexus/services/nexus-billing/internal/gateway"
	"nexus/services/nexus-billing/internal/idempotency"
	"nexus/services/nexus-billing/internal/metering"
	"nexus/services/nexus-billing/internal/subscription"
	pb "nexus/services/nexus-billing/pkg/pb/billing"
)

type BillingServer struct {
	pb.UnimplementedBillingServiceServer
	mu            sync.RWMutex
	bqClient      *metering.BigQueryClient
	aggregator    *metering.TokenAggregator
	idempotency   idempotency.Manager
	gateway       gateway.PaymentGatewayProvider
	subscriptions map[string]*domain.BillingSubscription
	plans         map[string]*domain.BillingPlan
	customers     map[string]*domain.BillingCustomer
}

func NewBillingServer(
	bqClient *metering.BigQueryClient,
	aggregator *metering.TokenAggregator,
	idem idempotency.Manager,
	gw gateway.PaymentGatewayProvider,
) *BillingServer {
	if aggregator == nil {
		aggregator = metering.NewTokenAggregator(bqClient)
	}
	if idem == nil {
		idem = idempotency.NewMemoryIdempotencyManager()
	}
	if gw == nil {
		gw = gateway.NewMockGatewayProvider()
	}

	s := &BillingServer{
		bqClient:      bqClient,
		aggregator:    aggregator,
		idempotency:   idem,
		gateway:       gw,
		subscriptions: make(map[string]*domain.BillingSubscription),
		plans:         make(map[string]*domain.BillingPlan),
		customers:     make(map[string]*domain.BillingCustomer),
	}
	s.seedDefaultPlans()
	return s
}

func (s *BillingServer) seedDefaultPlans() {
	s.plans["free"] = &domain.BillingPlan{
		ID:                      "free",
		Name:                    "Nexus Free Tier",
		AmountCents:             0,
		Currency:                "USD",
		BillingInterval:         "month",
		SeatLimit:               5,
		IncludedAITokens:        10000,
		TokenOverageRateCents1K: 2,
		IsActive:                true,
	}
	s.plans["pro"] = &domain.BillingPlan{
		ID:                      "pro",
		Name:                    "Nexus Pro Tier",
		AmountCents:             2000,
		Currency:                "USD",
		BillingInterval:         "month",
		SeatLimit:               100,
		IncludedAITokens:        500000,
		TokenOverageRateCents1K: 2,
		IsActive:                true,
	}
	s.plans["enterprise"] = &domain.BillingPlan{
		ID:                      "enterprise",
		Name:                    "Nexus Enterprise Tier",
		AmountCents:             10000,
		Currency:                "USD",
		BillingInterval:         "month",
		SeatLimit:               10000,
		IncludedAITokens:        5000000,
		TokenOverageRateCents1K: 1,
		IsActive:                true,
	}
}

func (s *BillingServer) SetSubscription(sub *domain.BillingSubscription) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.subscriptions[sub.TenantID] = sub
}

// 1. ReportUsage
func (s *BillingServer) ReportUsage(ctx context.Context, req *pb.ReportUsageRequest) (*pb.ReportUsageResponse, error) {
	if req.TenantId == "" {
		return nil, status.Error(codes.InvalidArgument, "tenant_id cannot be empty")
	}

	if req.Tokens <= 0 {
		return &pb.ReportUsageResponse{
			Success:              true,
			CurrentPeriodTokens: s.aggregator.GetCurrentTokens(req.TenantId),
		}, nil
	}

	total := s.aggregator.Increment(req.TenantId, req.Tokens)

	if s.bqClient != nil {
		rec := &metering.UsageRecord{
			EventID:          req.EventId,
			ServiceName:      req.ServiceName,
			TenantID:         req.TenantId,
			Model:            req.Model,
			Tokens:           req.Tokens,
			PromptTokens:     req.PromptTokens,
			CompletionTokens: req.CompletionTokens,
			ReasoningTokens:  req.ReasoningTokens,
		}
		if err := s.bqClient.RecordDetailedUsage(ctx, rec); err != nil {
			log.Printf("[billing] Failed to record usage to BigQuery for tenant %s: %v", req.TenantId, err)
		}
	} else {
		log.Printf("[billing-dryrun] Tenant: %s | Tokens: %d (Prompt: %d, Comp: %d, Reasoning: %d) | Model: %s | Event: %s",
			req.TenantId, req.Tokens, req.PromptTokens, req.CompletionTokens, req.ReasoningTokens, req.Model, req.EventId)
	}

	s.mu.RLock()
	sub := s.subscriptions[req.TenantId]
	planID := "free"
	if sub != nil {
		planID = sub.PlanID
	}
	plan := s.plans[planID]
	limit := int64(10000)
	if plan != nil {
		limit = plan.IncludedAITokens
	}
	s.mu.RUnlock()

	remaining := limit - total
	if remaining < 0 {
		remaining = 0
	}

	return &pb.ReportUsageResponse{
		Success:              true,
		CurrentPeriodTokens: total,
		QuotaRemaining:      remaining,
	}, nil
}

// 2. CheckQuota
func (s *BillingServer) CheckQuota(ctx context.Context, req *pb.CheckQuotaRequest) (*pb.CheckQuotaResponse, error) {
	if req.TenantId == "" {
		return nil, status.Error(codes.InvalidArgument, "tenant_id cannot be empty")
	}

	s.mu.RLock()
	sub := s.subscriptions[req.TenantId]
	planID := "free"
	if sub != nil {
		planID = sub.PlanID
	}
	plan := s.plans[planID]
	s.mu.RUnlock()

	tokensUsed := s.aggregator.GetCurrentTokens(req.TenantId)
	now := time.Now().UTC()

	decision := subscription.EvaluateQuota(sub, plan, tokensUsed, req.RequestedAmount, now)

	return &pb.CheckQuotaResponse{
		Allowed:       decision.Allowed,
		Reason:        decision.Reason,
		PlanId:        decision.PlanID,
		QuotaLimit:    decision.QuotaLimit,
		QuotaUsed:     decision.QuotaUsed,
		IsGracePeriod: decision.IsGracePeriod,
	}, nil
}

// 3. GetTenantUsage
func (s *BillingServer) GetTenantUsage(ctx context.Context, req *pb.GetTenantUsageRequest) (*pb.GetTenantUsageResponse, error) {
	if req.TenantId == "" {
		return nil, status.Error(codes.InvalidArgument, "tenant_id cannot be empty")
	}

	s.mu.RLock()
	sub := s.subscriptions[req.TenantId]
	planID := "free"
	if sub != nil {
		planID = sub.PlanID
	}
	plan := s.plans[planID]
	s.mu.RUnlock()

	tokensUsed := s.aggregator.GetCurrentTokens(req.TenantId)
	limit := int64(10000)
	seatLimit := int64(5)
	statusStr := "active"
	var periodEndUnix int64 = time.Now().AddDate(0, 1, 0).Unix()

	if plan != nil {
		limit = plan.IncludedAITokens
		seatLimit = int64(plan.SeatLimit)
	}
	if sub != nil {
		statusStr = string(sub.Status)
		periodEndUnix = sub.CurrentPeriodEnd.Unix()
	}

	var estimatedOverageCents int64 = 0
	if tokensUsed > limit && plan != nil {
		overageTokens := tokensUsed - limit
		estimatedOverageCents = (overageTokens / 1000) * plan.TokenOverageRateCents1K
	}

	return &pb.GetTenantUsageResponse{
		TenantId:              req.TenantId,
		PlanId:                planID,
		Status:                statusStr,
		TokensUsed:            tokensUsed,
		TokensLimit:           limit,
		SeatCount:             1,
		SeatLimit:             seatLimit,
		EstimatedOverageCents: estimatedOverageCents,
		PeriodEndUnix:         periodEndUnix,
	}, nil
}

// 4. GetCustomerBilling
func (s *BillingServer) GetCustomerBilling(ctx context.Context, req *pb.GetCustomerBillingRequest) (*pb.GetCustomerBillingResponse, error) {
	if req.TenantId == "" {
		return nil, status.Error(codes.InvalidArgument, "tenant_id cannot be empty")
	}

	s.mu.RLock()
	sub := s.subscriptions[req.TenantId]
	planID := "free"
	if sub != nil {
		planID = sub.PlanID
	}
	plan := s.plans[planID]
	s.mu.RUnlock()

	planName := "Nexus Free Tier"
	var amountCents int64 = 0
	currency := "USD"
	if plan != nil {
		planName = plan.Name
		amountCents = plan.AmountCents
		currency = plan.Currency
	}

	statusStr := "active"
	now := time.Now().UTC()
	startUnix := now.Unix()
	endUnix := now.AddDate(0, 1, 0).Unix()
	cancelAtPeriodEnd := false

	if sub != nil {
		statusStr = string(sub.Status)
		startUnix = sub.CurrentPeriodStart.Unix()
		endUnix = sub.CurrentPeriodEnd.Unix()
		cancelAtPeriodEnd = sub.CancelAtPeriodEnd
	}

	return &pb.GetCustomerBillingResponse{
		CustomerId:                  fmt.Sprintf("cus_%s", req.TenantId),
		TenantId:                    req.TenantId,
		PlanId:                      planID,
		PlanName:                    planName,
		Status:                      statusStr,
		Currency:                    currency,
		AmountCents:                 amountCents,
		CurrentPeriodStartUnix:      startUnix,
		CurrentPeriodEndUnix:        endUnix,
		CancelAtPeriodEnd:           cancelAtPeriodEnd,
		DefaultPaymentMethodLast4:   "4242",
		DefaultPaymentMethodBrand:   "visa",
	}, nil
}

// 5. CreateCheckoutSession
func (s *BillingServer) CreateCheckoutSession(ctx context.Context, req *pb.CreateCheckoutSessionRequest) (*pb.CreateCheckoutSessionResponse, error) {
	if req.TenantId == "" {
		return nil, status.Error(codes.InvalidArgument, "tenant_id cannot be empty")
	}
	if req.PlanId == "" {
		return nil, status.Error(codes.InvalidArgument, "plan_id cannot be empty")
	}

	// Idempotency check if key provided
	if req.IdempotencyKey != "" {
		payload := []byte(fmt.Sprintf("%s:%s:%s", req.TenantId, req.PlanId, req.UserEmail))
		_, shouldExec, err := s.idempotency.AcquireOrGet(ctx, req.TenantId, req.IdempotencyKey, "/checkout", "POST", payload)
		if err != nil {
			return nil, status.Errorf(codes.Aborted, "idempotency error: %v", err)
		}
		if !shouldExec {
			// Idempotent hit: return mock URL
			return &pb.CreateCheckoutSessionResponse{
				SessionId:   "cs_cached_" + req.IdempotencyKey,
				CheckoutUrl: "https://checkout.stripe.com/pay/cs_cached_" + req.IdempotencyKey,
			}, nil
		}
	}

	res, err := s.gateway.CreateCheckoutSession(ctx, gateway.CheckoutSessionParams{
		TenantID:       req.TenantId,
		UserID:         req.UserId,
		UserEmail:      req.UserEmail,
		PlanID:         req.PlanId,
		SuccessURL:     req.SuccessUrl,
		CancelURL:      req.CancelUrl,
		IdempotencyKey: req.IdempotencyKey,
	})
	if err != nil {
		return nil, status.Errorf(codes.Internal, "failed to create checkout session: %v", err)
	}

	if req.IdempotencyKey != "" {
		_ = s.idempotency.Complete(ctx, req.TenantId, req.IdempotencyKey, 200, []byte(res.CheckoutURL))
	}

	return &pb.CreateCheckoutSessionResponse{
		SessionId:   res.SessionID,
		CheckoutUrl: res.CheckoutURL,
	}, nil
}

// 6. CreatePortalSession
func (s *BillingServer) CreatePortalSession(ctx context.Context, req *pb.CreatePortalSessionRequest) (*pb.CreatePortalSessionResponse, error) {
	if req.TenantId == "" {
		return nil, status.Error(codes.InvalidArgument, "tenant_id cannot be empty")
	}

	res, err := s.gateway.CreatePortalSession(ctx, gateway.PortalSessionParams{
		TenantID:  req.TenantId,
		ReturnURL: req.ReturnUrl,
	})
	if err != nil {
		return nil, status.Errorf(codes.Internal, "failed to create portal session: %v", err)
	}

	return &pb.CreatePortalSessionResponse{
		PortalUrl: res.PortalURL,
	}, nil
}
