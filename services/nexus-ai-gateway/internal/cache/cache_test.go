package cache

import (
	"context"
	"sync"
	"testing"
	"time"
)

func TestHashKey_TenantIsolation(t *testing.T) {
	prompt := "Explain quantum computing"
	ragCtx := "Quantum computing utilizes qubits."
	modelHint := "quality"

	key1 := HashKey("tenant-alpha", prompt, ragCtx, modelHint)
	key2 := HashKey("tenant-bravo", prompt, ragCtx, modelHint)

	if key1 == key2 {
		t.Fatalf("cross-tenant cache collision detected! Keys must be tenant-isolated. key1=%s, key2=%s", key1, key2)
	}

	// Determinism
	key1Repeat := HashKey("tenant-alpha", prompt, ragCtx, modelHint)
	if key1 != key1Repeat {
		t.Fatalf("HashKey must be deterministic for identical parameters: %s != %s", key1, key1Repeat)
	}
}

func TestMemoryCache_SetGet(t *testing.T) {
	ctx := context.Background()
	c := NewMemoryCache(5 * time.Minute)
	defer c.Close()

	key := HashKey("tenant-1", "Hello", "Context", "fast")
	val := &CachedResponse{
		Content:          "Hello world!",
		Model:            "mock-llm",
		PromptTokens:     10,
		CompletionTokens: 20,
		ReasoningTokens:  5,
	}

	// Miss initially
	if got := c.Get(ctx, key); got != nil {
		t.Fatalf("expected cache miss, got %v", got)
	}

	// Set
	c.Set(ctx, key, val)

	// Hit
	got := c.Get(ctx, key)
	if got == nil {
		t.Fatalf("expected cache hit, got nil")
	}
	if got.Content != val.Content || got.Model != val.Model ||
		got.PromptTokens != val.PromptTokens || got.CompletionTokens != val.CompletionTokens ||
		got.ReasoningTokens != val.ReasoningTokens {
		t.Fatalf("cached value mismatch: %+v vs %+v", got, val)
	}
}

func TestMemoryCache_ConcurrentAccess(t *testing.T) {
	ctx := context.Background()
	c := NewMemoryCache(5 * time.Minute)
	defer c.Close()

	const numGoroutines = 50
	var wg sync.WaitGroup
	wg.Add(numGoroutines * 2)

	for i := 0; i < numGoroutines; i++ {
		tenantID := "tenant-concur"
		go func(id int) {
			defer wg.Done()
			key := HashKey(tenantID, "prompt", "", "fast")
			c.Set(ctx, key, &CachedResponse{
				Content:      "data",
				PromptTokens: int64(id),
			})
		}(i)

		go func(id int) {
			defer wg.Done()
			key := HashKey(tenantID, "prompt", "", "fast")
			_ = c.Get(ctx, key)
		}(i)
	}

	wg.Wait()
}
