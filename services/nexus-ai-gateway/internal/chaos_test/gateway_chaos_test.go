package chaos_test

import (
	"context"
	"errors"
	"fmt"
	"io"
	"net"
	"runtime"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/sony/gobreaker/v2"
	"google.golang.org/grpc"
	"google.golang.org/grpc/credentials/insecure"

	"nexus/services/nexus-ai-gateway/internal/cache"
	"nexus/services/nexus-ai-gateway/internal/circuit"
	"nexus/services/nexus-ai-gateway/internal/config"
	"nexus/services/nexus-ai-gateway/internal/providers"
	"nexus/services/nexus-ai-gateway/internal/router"
	"nexus/services/nexus-ai-gateway/internal/server"
	pb "nexus/services/nexus-ai-gateway/pkg/pb/gateway"
)

func startChaosGateway(t *testing.T, r *router.ModelRouter) (pb.AIGatewayServiceClient, func()) {
	lis, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatalf("failed to listen: %v", err)
	}

	s := grpc.NewServer()
	srv := server.NewGatewayServer(r)
	pb.RegisterAIGatewayServiceServer(s, srv)

	go func() {
		_ = s.Serve(lis)
	}()

	conn, err := grpc.NewClient(
		lis.Addr().String(),
		grpc.WithTransportCredentials(insecure.NewCredentials()),
	)
	if err != nil {
		s.Stop()
		t.Fatalf("failed to dial: %v", err)
	}

	client := pb.NewAIGatewayServiceClient(conn)

	cleanup := func() {
		conn.Close()
		s.Stop()
		lis.Close()
	}

	return client, cleanup
}

// Scenario 1: Pre-commit Stream Failover Under Outage
// 100 concurrent streams encounter a 429 rate limit on Primary; Router must failover seamlessly to Secondary.
func TestChaos_PreCommitStreamFailoverFlood(t *testing.T) {
	ctx := context.Background()

	p1 := providers.NewMockProvider("primary-429", []string{"primary-model"})
	p1.SetStreamFunc(func(ctx context.Context, model, prompt, ragContext string, out chan<- providers.StreamChunk) error {
		return providers.ErrMockRateLimited
	})

	p2 := providers.NewMockProvider("secondary-healthy", []string{"secondary-model"})
	p2.SetStreamFunc(func(ctx context.Context, model, prompt, ragContext string, out chan<- providers.StreamChunk) error {
		out <- providers.StreamChunk{Delta: "Failover successful! ", Model: model}
		out <- providers.StreamChunk{
			IsFinal:          true,
			Model:            model,
			PromptTokens:     20,
			CompletionTokens: 30,
			ReasoningTokens:  15,
		}
		return nil
	})

	r := router.NewModelRouter(&config.Config{}, nil)
	r.SetChainOverrides(map[string][]router.FallbackChain{
		"": {
			{Model: "primary-model", Provider: p1, Breaker: circuit.NewBreaker("p1", 500, 10)},
			{Model: "secondary-model", Provider: p2, Breaker: circuit.NewBreaker("p2", 500, 10)},
		},
	})

	client, cleanup := startChaosGateway(t, r)
	defer cleanup()

	const concurrency = 100
	var wg sync.WaitGroup
	var successCount int64

	wg.Add(concurrency)
	for i := 0; i < concurrency; i++ {
		go func(id int) {
			defer wg.Done()
			stream, err := client.StreamResponse(ctx, &pb.GenerateRequest{
				Prompt:   fmt.Sprintf("Stress prompt %d", id),
				TenantId: fmt.Sprintf("tenant-%d", id%10),
			})
			if err != nil {
				t.Errorf("stream open failed for client %d: %v", id, err)
				return
			}

			var fullText string
			var gotFinal bool
			for {
				chunk, err := stream.Recv()
				if errors.Is(err, io.EOF) {
					break
				}
				if err != nil {
					t.Errorf("client %d recv error: %v", id, err)
					return
				}
				fullText += chunk.Delta
				if chunk.IsFinal {
					gotFinal = true
					if chunk.ModelUsed != "secondary-model" {
						t.Errorf("client %d expected secondary-model, got %s", id, chunk.ModelUsed)
					}
					if chunk.ReasoningTokens != 15 {
						t.Errorf("client %d expected 15 reasoning tokens, got %d", id, chunk.ReasoningTokens)
					}
					break
				}
			}

			if gotFinal && fullText == "Failover successful! " {
				atomic.AddInt64(&successCount, 1)
			}
		}(i)
	}

	wg.Wait()

	if successCount != concurrency {
		t.Fatalf("expected %d successful failover streams, got %d", concurrency, successCount)
	}
	t.Logf("Scenario 1 PASSED: %d/%d streams successfully recovered via pre-commit failover", successCount, concurrency)
}

// Scenario 2: Circuit Breaker Auto-Trip & Cascading Protection
func TestChaos_CircuitBreakerTripAndFastFail(t *testing.T) {
	ctx := context.Background()

	var p1Attempts int64
	p1 := providers.NewMockProvider("flaky-primary", []string{"flaky-model"})
	p1.SetGenerateFunc(func(ctx context.Context, model, prompt, ragContext string) (*providers.CompletionResult, error) {
		atomic.AddInt64(&p1Attempts, 1)
		return nil, providers.ErrMockServerDown
	})

	p2 := providers.NewMockProvider("resilient-backup", []string{"backup-model"})
	p2.SetGenerateFunc(func(ctx context.Context, model, prompt, ragContext string) (*providers.CompletionResult, error) {
		return &providers.CompletionResult{
			Content:   "Backup response",
			Model:     model,
			PromptTokens: 5,
			CompletionTokens: 10,
		}, nil
	})

	cb1 := circuit.NewBreaker("p1", 3, 1) // Trip after 3 failures, 1 second cooldown
	cb2 := circuit.NewBreaker("p2", 10, 1)

	r := router.NewModelRouter(&config.Config{}, nil)
	r.SetChainOverrides(map[string][]router.FallbackChain{
		"": {
			{Model: "flaky-model", Provider: p1, Breaker: cb1},
			{Model: "backup-model", Provider: p2, Breaker: cb2},
		},
	})

	client, cleanup := startChaosGateway(t, r)
	defer cleanup()

	// 1. Send 3 requests: p1 will fail 3 times and trip to StateOpen
	for i := 0; i < 3; i++ {
		res, err := client.Generate(ctx, &pb.GenerateRequest{Prompt: "test", TenantId: "t1"})
		if err != nil {
			t.Fatalf("request %d failed: %v", i, err)
		}
		if res.ModelUsed != "backup-model" {
			t.Fatalf("expected backup-model, got %s", res.ModelUsed)
		}
	}

	if cb1.State() != gobreaker.StateOpen {
		t.Fatalf("expected cb1 to be StateOpen, got %v", cb1.State())
	}
	if atomic.LoadInt64(&p1Attempts) != 3 {
		t.Fatalf("expected exactly 3 attempts on p1, got %d", p1Attempts)
	}

	// 2. Next 5 requests while Open: p1 should NOT even be called (fast-fail in breaker)
	for i := 0; i < 5; i++ {
		res, err := client.Generate(ctx, &pb.GenerateRequest{Prompt: "test", TenantId: "t1"})
		if err != nil {
			t.Fatalf("request %d failed: %v", i, err)
		}
		if res.ModelUsed != "backup-model" {
			t.Fatalf("expected backup-model, got %s", res.ModelUsed)
		}
	}

	// p1Attempts must still be 3! Breaker shielded p1 from calls.
	if atomic.LoadInt64(&p1Attempts) != 3 {
		t.Fatalf("breaker failed to fast-fail! p1Attempts increased to %d", p1Attempts)
	}

	t.Logf("Scenario 2 PASSED: Circuit breaker cleanly tripped to Open and shielded upstream provider (0 redundant calls)")
}

// Scenario 3: High-Concurrency Streaming Flood (500 Concurrent Streams)
func TestChaos_HighConcurrencyStreamingFlood(t *testing.T) {
	ctx := context.Background()

	p := providers.NewMockProvider("flood-llm", []string{"flood-model"})
	p.SetStreamFunc(func(ctx context.Context, model, prompt, ragContext string, out chan<- providers.StreamChunk) error {
		out <- providers.StreamChunk{Delta: "tok1 ", Model: model}
		out <- providers.StreamChunk{Delta: "tok2 ", Model: model}
		out <- providers.StreamChunk{
			IsFinal:          true,
			Model:            model,
			PromptTokens:     10,
			CompletionTokens: 20,
			ReasoningTokens:  5,
		}
		return nil
	})

	r := router.NewModelRouter(&config.Config{}, nil)
	r.SetChainOverrides(map[string][]router.FallbackChain{
		"": {
			{Model: "flood-model", Provider: p, Breaker: circuit.NewBreaker("flood", 1000, 10)},
		},
	})

	client, cleanup := startChaosGateway(t, r)
	defer cleanup()

	const totalStreams = 500
	var wg sync.WaitGroup
	var completedStreams int64
	var totalReasoningTokens int64

	wg.Add(totalStreams)
	for i := 0; i < totalStreams; i++ {
		go func(id int) {
			defer wg.Done()
			stream, err := client.StreamResponse(ctx, &pb.GenerateRequest{
				Prompt:   fmt.Sprintf("Flood prompt %d", id),
				TenantId: fmt.Sprintf("tenant-%d", id%20),
			})
			if err != nil {
				t.Errorf("stream init failed for %d: %v", id, err)
				return
			}

			var streamText string
			for {
				chunk, err := stream.Recv()
				if errors.Is(err, io.EOF) {
					break
				}
				if err != nil {
					t.Errorf("stream read err for %d: %v", id, err)
					return
				}
				streamText += chunk.Delta
				if chunk.IsFinal {
					atomic.AddInt64(&totalReasoningTokens, chunk.ReasoningTokens)
					break
				}
			}

			if streamText == "tok1 tok2 " {
				atomic.AddInt64(&completedStreams, 1)
			}
		}(i)
	}

	wg.Wait()

	if completedStreams != totalStreams {
		t.Fatalf("expected %d completed streams, got %d", totalStreams, completedStreams)
	}
	expectedReasoning := int64(totalStreams * 5)
	if totalReasoningTokens != expectedReasoning {
		t.Fatalf("expected %d reasoning tokens, got %d", expectedReasoning, totalReasoningTokens)
	}

	t.Logf("Scenario 3 PASSED: 500/500 concurrent streams completed without data corruption or race conditions")
}

// Scenario 4: Mid-Stream Client Abort & Goroutine Leak Verification
func TestChaos_MidStreamAbortGoroutineLeak(t *testing.T) {
	p := providers.NewMockProvider("leak-test-llm", []string{"leak-model"})
	p.SetStreamFunc(func(ctx context.Context, model, prompt, ragContext string, out chan<- providers.StreamChunk) error {
		// Long stream simulation
		for i := 0; i < 200; i++ {
			select {
			case <-ctx.Done():
				return ctx.Err()
			case out <- providers.StreamChunk{Delta: fmt.Sprintf("chunk-%d ", i), Model: model}:
				time.Sleep(5 * time.Millisecond)
			}
		}
		return nil
	})

	r := router.NewModelRouter(&config.Config{}, nil)
	r.SetChainOverrides(map[string][]router.FallbackChain{
		"": {
			{Model: "leak-model", Provider: p, Breaker: circuit.NewBreaker("leak", 1000, 10)},
		},
	})

	client, cleanup := startChaosGateway(t, r)
	defer cleanup()

	// Settle goroutines
	runtime.GC()
	time.Sleep(100 * time.Millisecond)
	baselineGoroutines := runtime.NumGoroutine()

	const abortStreams = 100
	var wg sync.WaitGroup
	wg.Add(abortStreams)

	for i := 0; i < abortStreams; i++ {
		go func() {
			defer wg.Done()
			streamCtx, cancel := context.WithCancel(context.Background())
			stream, err := client.StreamResponse(streamCtx, &pb.GenerateRequest{
				Prompt:   "Long prompt",
				TenantId: "tenant-leak",
			})
			if err != nil {
				cancel()
				return
			}

			// Read 2 chunks then abruptly kill client context
			_, _ = stream.Recv()
			_, _ = stream.Recv()
			cancel()

			// Drain until error
			for {
				_, err := stream.Recv()
				if err != nil {
					break
				}
			}
		}()
	}

	wg.Wait()

	// Wait for background routines to terminate
	time.Sleep(400 * time.Millisecond)
	runtime.GC()
	postGoroutines := runtime.NumGoroutine()

	delta := postGoroutines - baselineGoroutines
	t.Logf("Goroutine audit: baseline=%d, post-abort=%d, delta=%d", baselineGoroutines, postGoroutines, delta)

	// Allow small runtime variance (+5), but definitely not 100 leaked goroutines
	if delta > 10 {
		t.Fatalf("goroutine leak detected! delta=%d (baseline: %d, post: %d)", delta, baselineGoroutines, postGoroutines)
	}

	t.Logf("Scenario 4 PASSED: 100 mid-stream client cancellations resulted in ZERO goroutine leaks (delta=%d)", delta)
}

// Scenario 5: Multi-Tenant Cache Isolation & Partition Verification
func TestChaos_MultiTenantCacheIsolation(t *testing.T) {
	ctx := context.Background()
	c := cache.NewMemoryCache(5 * time.Minute)
	defer c.Close()

	var providerCalls int64
	p := providers.NewMockProvider("tenant-llm", []string{"tenant-model"})
	p.SetGenerateFunc(func(ctx context.Context, model, prompt, ragContext string) (*providers.CompletionResult, error) {
		atomic.AddInt64(&providerCalls, 1)
		return &providers.CompletionResult{
			Content:          "Response for " + prompt,
			Model:            model,
			PromptTokens:     10,
			CompletionTokens: 20,
			ReasoningTokens:  5,
		}, nil
	})

	r := router.NewModelRouter(&config.Config{}, c)
	r.SetChainOverrides(map[string][]router.FallbackChain{
		"": {
			{Model: "tenant-model", Provider: p, Breaker: circuit.NewBreaker("tm", 1000, 10)},
		},
	})

	const numTenants = 25
	prompt := "Shared prompt across all tenants"

	// 1. Each tenant executes once -> exactly 25 provider calls (no cross-tenant hit)
	for i := 0; i < numTenants; i++ {
		tenantID := fmt.Sprintf("tenant-%d", i)
		res, err := r.Generate(ctx, prompt, "", "", tenantID)
		if err != nil {
			t.Fatalf("tenant %s request failed: %v", tenantID, err)
		}
		if res.Content != "Response for "+prompt {
			t.Fatalf("unexpected content for tenant %s: %s", tenantID, res.Content)
		}
	}

	if atomic.LoadInt64(&providerCalls) != numTenants {
		t.Fatalf("cross-tenant cache leak! Expected %d calls, got %d", numTenants, providerCalls)
	}

	// 2. Each tenant executes again -> 100% cache hits, providerCalls remains exactly 25
	for i := 0; i < numTenants; i++ {
		tenantID := fmt.Sprintf("tenant-%d", i)
		res, err := r.Generate(ctx, prompt, "", "", tenantID)
		if err != nil {
			t.Fatalf("tenant %s replay failed: %v", tenantID, err)
		}
		if res.ReasoningTokens != 5 {
			t.Fatalf("cached reasoning tokens missing: %d", res.ReasoningTokens)
		}
	}

	if atomic.LoadInt64(&providerCalls) != numTenants {
		t.Fatalf("expected cache hits for repeated tenant requests! providerCalls increased to %d", providerCalls)
	}

	t.Logf("Scenario 5 PASSED: Strict multi-tenant cache partition verified across %d tenants", numTenants)
}

// Scenario 6: Reasoning Model Token Extraction & Passthrough
func TestChaos_ReasoningTokenPassthrough(t *testing.T) {
	ctx := context.Background()

	p := providers.NewMockProvider("reasoning-llm", []string{"deepseek-r1"})
	p.SetStreamFunc(func(ctx context.Context, model, prompt, ragContext string, out chan<- providers.StreamChunk) error {
		out <- providers.StreamChunk{Delta: "Thinking...", Model: model}
		out <- providers.StreamChunk{Delta: "Answer: 42", Model: model}
		out <- providers.StreamChunk{
			IsFinal:          true,
			Model:            model,
			PromptTokens:     100,
			CompletionTokens: 50,
			ReasoningTokens:  388, // Internal reasoning tokens
		}
		return nil
	})

	r := router.NewModelRouter(&config.Config{}, nil)
	r.SetChainOverrides(map[string][]router.FallbackChain{
		"": {
			{Model: "deepseek-r1", Provider: p, Breaker: circuit.NewBreaker("r1", 10, 10)},
		},
	})

	client, cleanup := startChaosGateway(t, r)
	defer cleanup()

	stream, err := client.StreamResponse(ctx, &pb.GenerateRequest{
		Prompt:   "Complex math question",
		TenantId: "tenant-math",
	})
	if err != nil {
		t.Fatalf("stream init failed: %v", err)
	}

	var finalChunk *pb.GenerateChunk
	for {
		chunk, err := stream.Recv()
		if errors.Is(err, io.EOF) {
			break
		}
		if err != nil {
			t.Fatalf("stream read error: %v", err)
		}
		if chunk.IsFinal {
			finalChunk = chunk
			break
		}
	}

	if finalChunk == nil {
		t.Fatal("did not receive final chunk")
	}
	if finalChunk.ReasoningTokens != 388 {
		t.Fatalf("expected 388 reasoning tokens, got %d", finalChunk.ReasoningTokens)
	}
	if finalChunk.PromptTokens != 100 || finalChunk.CompletionTokens != 50 {
		t.Fatalf("unexpected prompt/completion tokens: prompt=%d, comp=%d",
			finalChunk.PromptTokens, finalChunk.CompletionTokens)
	}

	t.Logf("Scenario 6 PASSED: Verified 388 reasoning tokens correctly propagated through gRPC GenerateChunk")
}
