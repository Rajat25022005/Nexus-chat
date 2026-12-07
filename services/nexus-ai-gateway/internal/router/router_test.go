package router

import (
	"context"
	"errors"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"nexus/services/nexus-ai-gateway/internal/cache"
	"nexus/services/nexus-ai-gateway/internal/circuit"
	"nexus/services/nexus-ai-gateway/internal/config"
	"nexus/services/nexus-ai-gateway/internal/providers"
)

func TestModelRouter_UnaryFallback(t *testing.T) {
	ctx := context.Background()

	p1 := providers.NewMockProvider("primary", []string{"primary-model"})
	p1.SetGenerateFunc(func(ctx context.Context, model, prompt, ragContext string) (*providers.CompletionResult, error) {
		return nil, errors.New("primary down (503)")
	})

	p2 := providers.NewMockProvider("secondary", []string{"secondary-model"})
	p2.SetGenerateFunc(func(ctx context.Context, model, prompt, ragContext string) (*providers.CompletionResult, error) {
		return &providers.CompletionResult{
			Content:          "Success from secondary",
			Model:            model,
			PromptTokens:     20,
			CompletionTokens: 40,
		}, nil
	})

	cb1 := circuit.NewBreaker("p1", 3, 5)
	cb2 := circuit.NewBreaker("p2", 3, 5)

	r := &ModelRouter{
		chains: map[string][]FallbackChain{
			"fast": {
				{Model: "primary-model", Provider: p1, Breaker: cb1},
				{Model: "secondary-model", Provider: p2, Breaker: cb2},
			},
		},
	}

	res, err := r.Generate(ctx, "Hello", "", "fast", "tenant-test")
	if err != nil {
		t.Fatalf("expected fallback to succeed, got: %v", err)
	}

	if res.Content != "Success from secondary" || res.Model != "secondary-model" {
		t.Fatalf("unexpected result: %+v", res)
	}

	if atomic.LoadInt64(&p1.CallCount) != 1 {
		t.Fatalf("expected p1 to be called once, got %d", p1.CallCount)
	}
	if atomic.LoadInt64(&p2.CallCount) != 1 {
		t.Fatalf("expected p2 to be called once, got %d", p2.CallCount)
	}
}

func TestModelRouter_UnaryCacheHit(t *testing.T) {
	ctx := context.Background()
	c := cache.NewMemoryCache(5 * time.Minute)
	defer c.Close()

	p1 := providers.NewMockProvider("primary", []string{"model-1"})

	r := &ModelRouter{
		chains: map[string][]FallbackChain{
			"fast": {
				{Model: "model-1", Provider: p1, Breaker: circuit.NewBreaker("p1", 3, 5)},
			},
		},
		cache: c,
	}

	// First call -> Cache MISS -> Invokes p1
	res1, err := r.Generate(ctx, "prompt-abc", "ctx-xyz", "fast", "tenant-alpha")
	if err != nil {
		t.Fatalf("res1 failed: %v", err)
	}
	if atomic.LoadInt64(&p1.CallCount) != 1 {
		t.Fatalf("expected p1 call count 1, got %d", p1.CallCount)
	}

	// Second call -> Cache HIT -> p1 NOT invoked
	res2, err := r.Generate(ctx, "prompt-abc", "ctx-xyz", "fast", "tenant-alpha")
	if err != nil {
		t.Fatalf("res2 failed: %v", err)
	}
	if atomic.LoadInt64(&p1.CallCount) != 1 {
		t.Fatalf("cache hit must not invoke provider again! call count: %d", p1.CallCount)
	}
	if res2.Content != res1.Content {
		t.Fatalf("cache content mismatch: %s vs %s", res2.Content, res1.Content)
	}

	// Third call with DIFFERENT tenant -> Cache MISS -> Invokes p1
	_, err = r.Generate(ctx, "prompt-abc", "ctx-xyz", "fast", "tenant-bravo")
	if err != nil {
		t.Fatalf("res3 failed: %v", err)
	}
	if atomic.LoadInt64(&p1.CallCount) != 2 {
		t.Fatalf("cross-tenant must miss cache! call count: %d", p1.CallCount)
	}
}

func TestModelRouter_StreamPreCommitFailover(t *testing.T) {
	ctx := context.Background()

	// p1 fails immediately with 429 before sending any chunk
	p1 := providers.NewMockProvider("p1-ratelimited", []string{"p1-model"})
	p1.SetStreamFunc(func(ctx context.Context, model, prompt, ragContext string, out chan<- providers.StreamChunk) error {
		return providers.ErrMockRateLimited
	})

	// p2 succeeds and streams normally
	p2 := providers.NewMockProvider("p2-backup", []string{"p2-model"})
	p2.SetStreamFunc(func(ctx context.Context, model, prompt, ragContext string, out chan<- providers.StreamChunk) error {
		out <- providers.StreamChunk{Delta: "Hello ", Model: model}
		out <- providers.StreamChunk{Delta: "World!", Model: model}
		out <- providers.StreamChunk{IsFinal: true, Model: model, PromptTokens: 10, CompletionTokens: 5, ReasoningTokens: 2}
		return nil
	})

	cb1 := circuit.NewBreaker("p1", 3, 5)
	cb2 := circuit.NewBreaker("p2", 3, 5)

	r := &ModelRouter{
		chains: map[string][]FallbackChain{
			"": {
				{Model: "p1-model", Provider: p1, Breaker: cb1},
				{Model: "p2-model", Provider: p2, Breaker: cb2},
			},
		},
	}

	outChan := make(chan providers.StreamChunk, 16)
	errChan := make(chan error, 1)

	go func() {
		errChan <- r.StreamGenerate(ctx, "Test prompt", "", "", "tenant-1", outChan)
	}()

	var receivedText string
	var finalChunk *providers.StreamChunk
	for chunk := range outChan {
		receivedText += chunk.Delta
		if chunk.IsFinal {
			c := chunk
			finalChunk = &c
		}
	}

	if err := <-errChan; err != nil {
		t.Fatalf("expected stream failover to succeed seamlessly, got: %v", err)
	}

	if receivedText != "Hello World!" {
		t.Fatalf("unexpected stream text: got %q, want %q", receivedText, "Hello World!")
	}
	if finalChunk == nil || finalChunk.Model != "p2-model" {
		t.Fatalf("expected final chunk from p2-model, got %+v", finalChunk)
	}
	if finalChunk.ReasoningTokens != 2 {
		t.Fatalf("expected reasoning tokens 2, got %d", finalChunk.ReasoningTokens)
	}

	// Verify p1 was attempted and tripped breaker failure counter, then p2 was called
	if atomic.LoadInt64(&p1.StreamCount) != 1 {
		t.Fatalf("expected p1 StreamCount 1, got %d", p1.StreamCount)
	}
	if atomic.LoadInt64(&p2.StreamCount) != 1 {
		t.Fatalf("expected p2 StreamCount 1, got %d", p2.StreamCount)
	}
}

func TestModelRouter_StreamMidStreamInterruption(t *testing.T) {
	ctx := context.Background()

	// p1 sends 1 chunk then crashes
	p1 := providers.NewMockProvider("p1-unstable", []string{"p1-model"})
	p1.SetStreamFunc(func(ctx context.Context, model, prompt, ragContext string, out chan<- providers.StreamChunk) error {
		out <- providers.StreamChunk{Delta: "Starting stream...", Model: model}
		return errors.New("abrupt network socket disconnect")
	})

	// p2 is available in chain, but router must NOT failover mid-stream to avoid garbled output
	p2 := providers.NewMockProvider("p2-backup", []string{"p2-model"})

	r := &ModelRouter{
		chains: map[string][]FallbackChain{
			"": {
				{Model: "p1-model", Provider: p1, Breaker: circuit.NewBreaker("p1", 3, 5)},
				{Model: "p2-model", Provider: p2, Breaker: circuit.NewBreaker("p2", 3, 5)},
			},
		},
	}

	outChan := make(chan providers.StreamChunk, 16)
	errChan := make(chan error, 1)

	go func() {
		errChan <- r.StreamGenerate(ctx, "Test prompt", "", "", "tenant-1", outChan)
	}()

	var receivedCount int
	for chunk := range outChan {
		if chunk.Delta != "" {
			receivedCount++
		}
	}

	err := <-errChan
	if err == nil {
		t.Fatalf("expected stream interruption error, got nil")
	}
	if !strings.Contains(err.Error(), "stream interrupted") {
		t.Fatalf("expected 'stream interrupted' error, got %v", err)
	}
	if receivedCount != 1 {
		t.Fatalf("expected exactly 1 received chunk before abort, got %d", receivedCount)
	}
	if atomic.LoadInt64(&p2.StreamCount) != 0 {
		t.Fatalf("p2 must NOT be invoked after mid-stream commit! stream count: %d", p2.StreamCount)
	}
}

func TestModelRouter_StreamContextCancellation(t *testing.T) {
	ctx, cancel := context.WithCancel(context.Background())

	p1 := providers.NewMockProvider("p1-slow", []string{"p1-model"})
	p1.SetStreamFunc(func(ctx context.Context, model, prompt, ragContext string, out chan<- providers.StreamChunk) error {
		for i := 0; i < 100; i++ {
			select {
			case <-ctx.Done():
				return ctx.Err()
			case out <- providers.StreamChunk{Delta: "token", Model: model}:
				time.Sleep(10 * time.Millisecond)
			}
		}
		return nil
	})

	r := &ModelRouter{
		chains: map[string][]FallbackChain{
			"": {
				{Model: "p1-model", Provider: p1, Breaker: circuit.NewBreaker("p1", 3, 5)},
			},
		},
	}

	outChan := make(chan providers.StreamChunk, 16)
	errChan := make(chan error, 1)

	go func() {
		errChan <- r.StreamGenerate(ctx, "Cancel test", "", "", "tenant-1", outChan)
	}()

	// Read 2 chunks then cancel
	<-outChan
	<-outChan
	cancel()

	// Drain remaining
	for range outChan {
	}

	err := <-errChan
	if !errors.Is(err, context.Canceled) {
		t.Fatalf("expected context.Canceled, got: %v", err)
	}
}

func TestModelRouter_NewModelRouterConfig(t *testing.T) {
	cfg := &config.Config{
		CBMaxFailures: 3,
		CBTimeoutSec:  5,
		Groq: config.ProviderConfig{
			Name:   "groq",
			APIKey: "mock-key",
			Models: []string{"llama-3.3-70b-versatile"},
		},
	}

	r := NewModelRouter(cfg, nil)
	if r == nil {
		t.Fatal("expected non-nil ModelRouter")
	}

	chain := r.chains["fast"]
	if len(chain) == 0 {
		t.Fatal("expected non-empty fast chain with configured groq key")
	}
}
