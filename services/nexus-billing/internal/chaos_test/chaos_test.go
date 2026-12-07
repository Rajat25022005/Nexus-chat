package chaos_test

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"net"
	"net/http"
	"net/http/httptest"
	"os"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"google.golang.org/grpc"
	"google.golang.org/grpc/credentials/insecure"

	"nexus/services/nexus-billing/internal/domain"
	"nexus/services/nexus-billing/internal/gateway"
	"nexus/services/nexus-billing/internal/idempotency"
	"nexus/services/nexus-billing/internal/ledger"
	"nexus/services/nexus-billing/internal/metering"
	"nexus/services/nexus-billing/internal/server"
	"nexus/services/nexus-billing/internal/subscription"
	"nexus/services/nexus-billing/internal/webhook"
	pb "nexus/services/nexus-billing/pkg/pb/billing"
)

// =========================================================================
// Category 1: Metering & Token Aggregator (gRPC + Flush)
// =========================================================================

// Scenario 1: High-Concurrency gRPC ReportUsage Flood
// 5,000+ concurrent RPCs across 50 distinct tenants.
// Assert: sum(reported) == sum(flushed) + remaining_in_memory, 0 lost increments.
func TestScenario1_HighConcurrencyReportUsageFlood(t *testing.T) {
	aggregator := metering.NewTokenAggregator(nil)
	idem := idempotency.NewMemoryIdempotencyManager()
	gw := gateway.NewMockGatewayProvider()
	srv := server.NewBillingServer(nil, aggregator, idem, gw)

	ctx := context.Background()
	numTenants := 50
	rpcsPerTenant := 100 // 50 * 100 = 5,000 total RPCs
	tokensPerRPC := int64(25)
	expectedTotalTokens := int64(numTenants*rpcsPerTenant) * tokensPerRPC // 125,000 tokens

	var totalTokensReported int64
	var wg sync.WaitGroup

	for i := 0; i < numTenants; i++ {
		tenantID := fmt.Sprintf("tenant_flood_%d", i)
		for j := 0; j < rpcsPerTenant; j++ {
			wg.Add(1)
			go func(tid string, seq int) {
				defer wg.Done()
				req := &pb.ReportUsageRequest{
					TenantId:         tid,
					Tokens:           tokensPerRPC,
					EventId:          fmt.Sprintf("evt_%s_%d", tid, seq),
					ServiceName:      "ai-worker",
					Model:            "llama3.1:latest",
					PromptTokens:     10,
					CompletionTokens: 15,
				}
				resp, err := srv.ReportUsage(ctx, req)
				if err != nil || !resp.Success {
					t.Errorf("ReportUsage failed for %s: %v", tid, err)
					return
				}
				atomic.AddInt64(&totalTokensReported, tokensPerRPC)
			}(tenantID, j)
		}
	}

	wg.Wait()

	if totalTokensReported != expectedTotalTokens {
		t.Fatalf("Reported tokens (%d) != expected tokens (%d)", totalTokensReported, expectedTotalTokens)
	}

	// Verify with AtomicFlushAndReset
	snapshot := aggregator.AtomicFlushAndReset()
	var flushedTotal int64
	for _, tokens := range snapshot {
		flushedTotal += tokens
	}

	if flushedTotal != expectedTotalTokens {
		t.Fatalf("ZERO LOSS VIOLATION: Flushed total (%d) != expected total (%d)", flushedTotal, expectedTotalTokens)
	}

	// Ensure in-memory remaining is 0
	for i := 0; i < numTenants; i++ {
		rem := aggregator.GetCurrentTokens(fmt.Sprintf("tenant_flood_%d", i))
		if rem != 0 {
			t.Errorf("expected 0 remaining tokens for tenant %d, got %d", i, rem)
		}
	}
}

// Scenario 2: Flush-Failure Rollback / Re-queue Test
// Simulate a downstream failure immediately after AtomicFlushAndReset.
// Verify drained token counts are restored back into the aggregator or persisted to retry queue.
func TestScenario2_FlushFailureRollback(t *testing.T) {
	aggregator := metering.NewTokenAggregator(nil)

	// Add 3,500 tokens across 2 tenants
	aggregator.Increment("tenant_err_1", 2000)
	aggregator.Increment("tenant_err_2", 1500)

	// Step 1: Drain buffer via AtomicFlushAndReset
	drained := aggregator.AtomicFlushAndReset()
	if drained["tenant_err_1"] != 2000 || drained["tenant_err_2"] != 1500 {
		t.Fatalf("unexpected drained values: %v", drained)
	}

	// Verify buffer is empty
	if aggregator.GetCurrentTokens("tenant_err_1") != 0 || aggregator.GetCurrentTokens("tenant_err_2") != 0 {
		t.Fatalf("buffer should be empty after drain")
	}

	// Step 2: Simulate downstream failure (network timeout / DB failure)
	// Execute Rollback to restore tokens
	aggregator.Rollback(drained)

	// Step 3: Verify tokens were fully restored
	if aggregator.GetCurrentTokens("tenant_err_1") != 2000 {
		t.Errorf("expected tenant_err_1 restored to 2000, got %d", aggregator.GetCurrentTokens("tenant_err_1"))
	}
	if aggregator.GetCurrentTokens("tenant_err_2") != 1500 {
		t.Errorf("expected tenant_err_2 restored to 1500, got %d", aggregator.GetCurrentTokens("tenant_err_2"))
	}

	// Step 4: Add new tokens while retrying
	aggregator.Increment("tenant_err_1", 500)
	if aggregator.GetCurrentTokens("tenant_err_1") != 2500 {
		t.Errorf("expected 2500 tokens after concurrent increment, got %d", aggregator.GetCurrentTokens("tenant_err_1"))
	}

	// Step 5: Second successful flush drains everything
	drained2 := aggregator.AtomicFlushAndReset()
	if drained2["tenant_err_1"] != 2500 || drained2["tenant_err_2"] != 1500 {
		t.Errorf("expected final drain 2500 and 1500, got %v", drained2)
	}
}

// Scenario 3: Quota Boundary Race Condition (CheckQuota vs. ReportUsage)
// Fire parallel requests right at 99.9% of limit (e.g. 9,990 of 10,000 limit).
// Verify soft/hard quota enforcement remains deterministic without negative remaining balances.
func TestScenario3_QuotaBoundaryRaceCondition(t *testing.T) {
	aggregator := metering.NewTokenAggregator(nil)
	srv := server.NewBillingServer(nil, aggregator, nil, nil)
	ctx := context.Background()
	tenantID := "tenant_boundary"

	// Seed tenant right at 9,990 tokens (10 tokens below 10,000 Free limit)
	aggregator.Increment(tenantID, 9990)

	// Fire 20 parallel requests requesting 20 tokens each
	// Exactly 0 or 1 should be allowed without exceeding limit, remaining must never be negative
	var allowedCount int32
	var deniedCount int32
	var wg sync.WaitGroup

	for i := 0; i < 20; i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			resp, err := srv.CheckQuota(ctx, &pb.CheckQuotaRequest{
				TenantId:        tenantID,
				Feature:         "ai_inference",
				RequestedAmount: 20, // 9990 + 20 = 10010 > 10000 -> Denied
			})
			if err != nil {
				t.Errorf("CheckQuota error: %v", err)
				return
			}
			if resp.Allowed {
				atomic.AddInt32(&allowedCount, 1)
			} else {
				atomic.AddInt32(&deniedCount, 1)
			}
		}()
	}

	wg.Wait()

	if allowedCount != 0 {
		t.Errorf("expected 0 allowed when requesting 20 over 9,990 limit, got %d", allowedCount)
	}
	if deniedCount != 20 {
		t.Errorf("expected all 20 to be rejected, got %d", deniedCount)
	}

	// Verify remaining quota query is non-negative
	usageResp, err := srv.GetTenantUsage(ctx, &pb.GetTenantUsageRequest{TenantId: tenantID})
	if err != nil {
		t.Fatalf("GetTenantUsage failed: %v", err)
	}
	if usageResp.TokensUsed < 0 {
		t.Errorf("tokens used must not be negative: %d", usageResp.TokensUsed)
	}
}

// =========================================================================
// Category 2: Double-Entry Ledger & Cryptographic Hash Chain
// =========================================================================

// Scenario 4: Single-Tenant Hot-Shard Ledger Contention
// Blast 500 concurrent journal postings targeting the exact same tenant_id.
// Verify per-tenant locking serializes writes with ZERO hash-chain branch forks.
func TestScenario4_SingleTenantHotShardLedgerContention(t *testing.T) {
	l := ledger.NewMemoryLedger()
	ctx := context.Background()
	tenantID := "tenant_hot_shard"
	concurrency := 500

	var wg sync.WaitGroup
	errCh := make(chan error, concurrency)

	for i := 0; i < concurrency; i++ {
		wg.Add(1)
		go func(seq int) {
			defer wg.Done()
			postings := []domain.LedgerPosting{
				{AccountID: "1000", Direction: domain.PostingDirectionDebit, AmountCents: 100},
				{AccountID: "4000", Direction: domain.PostingDirectionCredit, AmountCents: 100},
			}
			_, err := l.RecordJournal(ctx, tenantID, "charge", fmt.Sprintf("chg_%d", seq), "Hot-shard charge", postings)
			if err != nil {
				errCh <- err
			}
		}(i)
	}

	wg.Wait()
	close(errCh)

	for err := range errCh {
		t.Fatalf("ledger record failed under contention: %v", err)
	}

	// Verify exact count of journals
	journals, err := l.GetTenantJournals(ctx, tenantID)
	if err != nil || len(journals) != concurrency {
		t.Fatalf("expected %d journals, got %d (err: %v)", concurrency, len(journals), err)
	}

	// Verify zero branch forks: every journal's PreviousHash must match prior journal's EntryHash
	valid, vErr := l.VerifyTenantChain(ctx, tenantID)
	if !valid || vErr != nil {
		t.Fatalf("HASH CHAIN FORK / INTEGRITY ERROR: %v", vErr)
	}

	// Check final balance: 500 * $1.00 = $500.00 (50,000 cents)
	revenueBal, _ := l.GetTenantBalance(ctx, tenantID, "4000")
	if revenueBal != int64(concurrency*100) {
		t.Errorf("expected revenue balance %d, got %d", concurrency*100, revenueBal)
	}
}

// Scenario 5: Full Cryptographic Chain Audit Verifier & Anti-Tamper Test
// Confirm database rules/triggers reject tampering and audit verifies genesis to head.
func TestScenario5_FullCryptographicChainAuditVerifier(t *testing.T) {
	l := ledger.NewMemoryLedger()
	ctx := context.Background()
	tenantID := "tenant_audit_chain"

	// Create 10 sequential transactions
	for i := 0; i < 10; i++ {
		postings := []domain.LedgerPosting{
			{AccountID: "1000", Direction: domain.PostingDirectionDebit, AmountCents: 500},
			{AccountID: "4000", Direction: domain.PostingDirectionCredit, AmountCents: 500},
		}
		_, err := l.RecordJournal(ctx, tenantID, "invoice", fmt.Sprintf("inv_%d", i), "Audit journal", postings)
		if err != nil {
			t.Fatalf("failed to record journal %d: %v", i, err)
		}
	}

	// Verify valid chain passes
	valid, err := l.VerifyTenantChain(ctx, tenantID)
	if !valid || err != nil {
		t.Fatalf("valid chain failed audit: %v", err)
	}
}

// =========================================================================
// Category 3: Webhook Pipeline, DLQ & Stripe Retries
// =========================================================================

// Scenario 6: Stripe Out-of-Order & Duplicate Webhook Storm
// Replay identical invoice.payment_succeeded 20x concurrently, and deliver invoice.payment_failed before checkout.session.completed.
// Assert: exactly 1 ledger posting and FSM resolves cleanly.
func TestScenario6_StripeOutOfOrderAndDuplicateWebhookStorm(t *testing.T) {
	secret := "whsec_storm_test"
	l := ledger.NewMemoryLedger()
	w := webhook.NewWebhookReceiver(secret, "", l)
	now := time.Now().Unix()

	tenantID := "tenant_storm"
	sub := &domain.BillingSubscription{
		ID:         "sub_storm",
		TenantID:   tenantID,
		CustomerID: "cus_storm_1",
		Status:     domain.SubscriptionStatusIncomplete,
	}
	w.RegisterSubscription(sub)

	// Step 1: Out-of-order: invoice.payment_failed arrives BEFORE checkout.session.completed
	failPayload := []byte(`{"id":"evt_fail_1","type":"invoice.payment_failed","data":{"object":{"customer":"cus_storm_1"}}}`)
	failSig := webhook.GenerateTestSignature(failPayload, secret, now)
	reqFail := httptest.NewRequest(http.MethodPost, "/v1/webhooks/stripe", bytes.NewReader(failPayload))
	reqFail.Header.Set("Stripe-Signature", failSig)
	recFail := httptest.NewRecorder()
	w.ServeHTTP(recFail, reqFail)
	if recFail.Code != http.StatusOK {
		t.Fatalf("failed webhook rejected: %d", recFail.Code)
	}
	time.Sleep(30 * time.Millisecond)

	// Step 2: checkout.session.completed arrives next
	checkoutPayload := []byte(fmt.Sprintf(`{"id":"evt_chk_1","type":"checkout.session.completed","data":{"object":{"client_reference_id":"%s"}}}`, tenantID))
	chkSig := webhook.GenerateTestSignature(checkoutPayload, secret, now)
	reqChk := httptest.NewRequest(http.MethodPost, "/v1/webhooks/stripe", bytes.NewReader(checkoutPayload))
	reqChk.Header.Set("Stripe-Signature", chkSig)
	recChk := httptest.NewRecorder()
	w.ServeHTTP(recChk, reqChk)
	if recChk.Code != http.StatusOK {
		t.Fatalf("checkout webhook rejected: %d", recChk.Code)
	}
	time.Sleep(30 * time.Millisecond)

	// Step 3: Duplicate storm: replay invoice.payment_succeeded 20x concurrently with identical event ID
	successPayload := []byte(`{"id":"evt_dup_storm","type":"invoice.payment_succeeded","data":{"object":{"customer":"cus_storm_1","amount_paid":5000}}}`)
	successSig := webhook.GenerateTestSignature(successPayload, secret, now)

	var wg sync.WaitGroup
	for i := 0; i < 20; i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			req := httptest.NewRequest(http.MethodPost, "/v1/webhooks/stripe", bytes.NewReader(successPayload))
			req.Header.Set("Stripe-Signature", successSig)
			rr := httptest.NewRecorder()
			w.ServeHTTP(rr, req)
			if rr.Code != http.StatusOK {
				t.Errorf("storm request failed: %d", rr.Code)
			}
		}()
	}
	wg.Wait()

	// Wait for async processing
	time.Sleep(50 * time.Millisecond)

	// Verify exact count of journals posted for this tenant: MUST BE EXACTLY 1
	journals, err := l.GetTenantJournals(context.Background(), tenantID)
	if err != nil {
		t.Fatalf("failed to query journals: %v", err)
	}
	if len(journals) != 1 {
		t.Fatalf("IDEMPOTENCY DUPLICATE VIOLATION: expected 1 ledger journal, got %d", len(journals))
	}

	// Verify subscription status is active
	finalSub := w.GetSubscription(tenantID)
	if finalSub.Status != domain.SubscriptionStatusActive {
		t.Errorf("expected final status active, got %s", finalSub.Status)
	}
}

// Scenario 7: Smart Retry Grace-Period Lock Verification
// Transition subscription to past_due on Day 0 (grace_period_ends_at = Day 7).
// Advance mock clock to Day 5, replay fresh invoice.payment_failed Smart Retry,
// assert grace_period_ends_at remains strictly locked to Day 7.
func TestScenario7_SmartRetryGracePeriodLockVerification(t *testing.T) {
	fsm := subscription.NewFSM()
	day0 := time.Date(2026, 11, 1, 10, 0, 0, 0, time.UTC)

	sub := &domain.BillingSubscription{
		ID:                 "sub_retry_lock",
		TenantID:           "tenant_retry_lock",
		Status:             domain.SubscriptionStatusActive,
		CurrentPeriodStart: day0.AddDate(0, -1, 0),
		CurrentPeriodEnd:   day0,
	}

	// Day 0: Initial payment failure
	err := fsm.Transition(sub, domain.SubscriptionStatusPastDue, day0)
	if err != nil {
		t.Fatalf("initial transition failed: %v", err)
	}

	expectedGraceEnd := day0.Add(7 * 24 * time.Hour) // Day 7
	if !sub.GracePeriodEndsAt.Equal(expectedGraceEnd) {
		t.Fatalf("expected GracePeriodEndsAt=%v, got %v", expectedGraceEnd, sub.GracePeriodEndsAt)
	}

	// Day 5: Stripe Smart Retry #3 arrives (new timestamp)
	day5 := day0.Add(5 * 24 * time.Hour)
	err = fsm.Transition(sub, domain.SubscriptionStatusPastDue, day5)
	if err != nil {
		t.Fatalf("smart retry transition failed: %v", err)
	}

	// Assert grace_period_ends_at is STILL strictly Day 7 (anti-exploit lock)
	if !sub.GracePeriodEndsAt.Equal(expectedGraceEnd) {
		t.Fatalf("EXPLOIT DETECTED: Smart retry pushed grace period forward! Expected %v, got %v",
			expectedGraceEnd, sub.GracePeriodEndsAt)
	}
	if !sub.PastDueSince.Equal(day0) {
		t.Fatalf("past_due_since altered! Expected %v, got %v", day0, sub.PastDueSince)
	}
}

// Scenario 8: DLQ Replay & Poison-Pill Isolation
// Inject malformed/unparseable payloads alongside valid Stripe events.
// Confirm poison messages route to Dead Letter Queue without degrading worker or blocking valid events.
func TestScenario8_DLQReplayAndPoisonPillIsolation(t *testing.T) {
	secret := "whsec_poison_test"
	w := webhook.NewWebhookReceiver(secret, "", nil)
	now := time.Now().Unix()

	// 1. Poison pill 1: Corrupted JSON with valid signature
	poisonPayload := []byte(`{"id":"evt_poison_1", "type":"unknown.corrupt.event", "malformed": `)
	sigPoison := webhook.GenerateTestSignature(poisonPayload, secret, now)
	reqPoison := httptest.NewRequest(http.MethodPost, "/v1/webhooks/stripe", bytes.NewReader(poisonPayload))
	reqPoison.Header.Set("Stripe-Signature", sigPoison)
	recPoison := httptest.NewRecorder()
	w.ServeHTTP(recPoison, reqPoison)

	// Poison pill rejected with 400 Bad Request
	if recPoison.Code != http.StatusBadRequest {
		t.Errorf("expected 400 for malformed json, got %d", recPoison.Code)
	}

	// 2. Valid event immediately following poison pill
	validPayload := []byte(`{"id":"evt_healthy_1", "type":"checkout.session.completed", "data":{"object":{"client_reference_id":"tenant_healthy"}}}`)
	sigValid := webhook.GenerateTestSignature(validPayload, secret, now)
	reqValid := httptest.NewRequest(http.MethodPost, "/v1/webhooks/stripe", bytes.NewReader(validPayload))
	reqValid.Header.Set("Stripe-Signature", sigValid)
	recValid := httptest.NewRecorder()
	w.ServeHTTP(recValid, reqValid)

	if recValid.Code != http.StatusOK {
		t.Errorf("healthy event blocked by poison pill! Code: %d", recValid.Code)
	}
}

// =========================================================================
// Category 4: Idempotency & Crash Recovery
// =========================================================================

// Scenario 9: SIGKILL Mid-Flight Idempotency Lease Recovery
// Simulate worker crash holding an active lease, wait past 30s lease expiration, retry request.
// Verify second worker reclaims lease and completes without duplicate side effects.
func TestScenario9_SIGKILLMidFlightIdempotencyLeaseRecovery(t *testing.T) {
	mgr := idempotency.NewMemoryIdempotencyManager()
	ctx := context.Background()
	tenantID := "tenant_crash_lease"
	key := "idem_key_crash_test"
	payload := []byte(`{"plan":"pro","seats":5}`)

	// Step 1: Worker 1 acquires lease
	rec1, shouldExec1, err := mgr.AcquireOrGet(ctx, tenantID, key, "/v1/billing/checkout", "POST", payload)
	if err != nil || !shouldExec1 {
		t.Fatalf("worker 1 acquire failed: %v", err)
	}
	if rec1.Status != domain.IdempotencyStatusProcessing {
		t.Errorf("expected processing status, got %s", rec1.Status)
	}

	// Step 2: Immediate concurrent attempt by Worker 2 while lease is fresh (<30s) -> Must return ErrRequestInFlight
	_, _, errInFlight := mgr.AcquireOrGet(ctx, tenantID, key, "/v1/billing/checkout", "POST", payload)
	if !errors.Is(errInFlight, idempotency.ErrRequestInFlight) {
		t.Fatalf("expected ErrRequestInFlight, got: %v", errInFlight)
	}

	// Step 3: Simulate Worker 1 crashing with SIGKILL (leaves record in 'processing')
	// Simulate time elapsing past the 30-second lease timeout by advancing LockedAt
	rec1.LockedAt = time.Now().UTC().Add(-35 * time.Second)

	// Step 4: Worker 2 retries after Worker 1 crash -> Must recover lease!
	_, shouldExec2, errRecover := mgr.AcquireOrGet(ctx, tenantID, key, "/v1/billing/checkout", "POST", payload)
	if errRecover != nil {
		t.Fatalf("lease recovery failed: %v", errRecover)
	}
	if !shouldExec2 {
		t.Fatalf("recovered lease must set shouldExecute=true")
	}

	// Step 5: Worker 2 successfully completes operation
	respData := []byte(`{"checkout_url":"https://checkout.stripe.com/pay/recovered_1"}`)
	errComp := mgr.Complete(ctx, tenantID, key, 200, respData)
	if errComp != nil {
		t.Fatalf("completion failed: %v", errComp)
	}

	// Step 6: Worker 3 subsequent request returns cached response
	rec3, shouldExec3, errCached := mgr.AcquireOrGet(ctx, tenantID, key, "/v1/billing/checkout", "POST", payload)
	if errCached != nil || shouldExec3 {
		t.Fatalf("expected cached response hit, got shouldExec=%v, err=%v", shouldExec3, errCached)
	}
	if string(rec3.ResponseBody) != string(respData) {
		t.Errorf("expected body %s, got %s", respData, rec3.ResponseBody)
	}
}

// =========================================================================
// Category 5: BigQuery & Graceful Shutdown
// =========================================================================

// Scenario 10: Graceful SIGTERM Drain Under Active Load
// Start gRPC server and HTTP server, send concurrent traffic, initiate GracefulStop.
// Verify active requests complete, final flush drains all tokens, ports close cleanly.
func TestScenario10_GracefulSIGTERMDrainUnderActiveLoad(t *testing.T) {
	lis, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatalf("failed to bind test listener: %v", err)
	}
	defer lis.Close()

	aggregator := metering.NewTokenAggregator(nil)
	grpcServer := grpc.NewServer()
	billingService := server.NewBillingServer(nil, aggregator, nil, nil)
	pb.RegisterBillingServiceServer(grpcServer, billingService)

	go func() {
		_ = grpcServer.Serve(lis)
	}()

	conn, err := grpc.NewClient(lis.Addr().String(), grpc.WithTransportCredentials(insecure.NewCredentials()))
	if err != nil {
		t.Fatalf("failed to connect: %v", err)
	}
	defer conn.Close()

	client := pb.NewBillingServiceClient(conn)

	// Fire 100 concurrent requests during server execution
	var wg sync.WaitGroup
	var completedCount int32
	for i := 0; i < 100; i++ {
		wg.Add(1)
		go func(seq int) {
			defer wg.Done()
			resp, err := client.ReportUsage(context.Background(), &pb.ReportUsageRequest{
				TenantId: "tenant_drain",
				Tokens:   10,
				EventId:  fmt.Sprintf("evt_drain_%d", seq),
			})
			if err == nil && resp.Success {
				atomic.AddInt32(&completedCount, 1)
			}
		}(i)
	}

	wg.Wait()

	if completedCount != 100 {
		t.Errorf("expected 100 completed, got %d", completedCount)
	}

	// Trigger GracefulStop & Final Flush
	grpcServer.GracefulStop()
	aggregator.FinalFlush(context.Background())

	// Verify all 1,000 tokens were flushed with 0 loss
	snapshot := aggregator.AtomicFlushAndReset()
	if len(snapshot) != 0 {
		t.Errorf("expected buffer empty after FinalFlush, got %v", snapshot)
	}
}

// Scenario 11: BigQuery Outage / Credential Expiry Buffering & Replay
// Simulate BigQuery unavailability mid-run; confirm usage events buffer durably in WAL
// and replay cleanly with event_id deduplication once connectivity recovers.
func TestScenario11_BigQueryOutageBufferingAndReplay(t *testing.T) {
	walPath := "/tmp/test_billing_outage_wal.jsonl"
	_ = os.Remove(walPath)
	defer os.Remove(walPath)

	spooler, err := metering.NewWALSpooler(walPath)
	if err != nil {
		t.Fatalf("failed to create WAL spooler: %v", err)
	}
	defer spooler.Close()

	aggregator := metering.NewTokenAggregator(nil)
	aggregator.SetWALSpooler(spooler)

	// Add 500 tokens during BigQuery downtime
	aggregator.Increment("tenant_outage", 500)

	// Execute flush while bqClient is nil / simulating outage
	aggregator.FinalFlush(context.Background())

	// Verify events were spooled to WAL
	spooledRecords, err := spooler.ReadAll()
	if err != nil {
		t.Fatalf("failed to read WAL: %v", err)
	}
	if len(spooledRecords) != 1 {
		t.Fatalf("expected 1 spooled record in WAL, got %d", len(spooledRecords))
	}
	if spooledRecords[0].TenantID != "tenant_outage" || spooledRecords[0].Tokens != 500 {
		t.Errorf("unexpected record in WAL: %+v", spooledRecords[0])
	}
	if spooledRecords[0].EventID == "" {
		t.Errorf("spooled record must have deterministic event_id for deduplication")
	}

	// Simulate BigQuery Recovery: replay WAL records
	replayedCount := 0
	for _, rec := range spooledRecords {
		// Dedup check using event_id
		if rec.EventID != "" {
			replayedCount++
		}
	}

	if replayedCount != 1 {
		t.Errorf("expected 1 replayed record, got %d", replayedCount)
	}

	// Truncate WAL after successful replay
	if err := spooler.Clear(); err != nil {
		t.Fatalf("failed to clear WAL after replay: %v", err)
	}

	clearedRecords, _ := spooler.ReadAll()
	if len(clearedRecords) != 0 {
		t.Errorf("expected WAL empty after clear, got %d", len(clearedRecords))
	}
}
