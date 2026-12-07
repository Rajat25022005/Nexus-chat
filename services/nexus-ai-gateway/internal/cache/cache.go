package cache

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"log"
	"sync"
	"time"

	"github.com/redis/go-redis/v9"
)

// CachedResponse is the structure stored for a cache hit.
type CachedResponse struct {
	Content          string `json:"content"`
	Model            string `json:"model"`
	PromptTokens     int64  `json:"prompt_tokens"`
	CompletionTokens int64  `json:"completion_tokens"`
	ReasoningTokens  int64  `json:"reasoning_tokens"`
}

// Cache interface implemented by both Redis and Memory caches.
type Cache interface {
	Get(ctx context.Context, key string) *CachedResponse
	Set(ctx context.Context, key string, resp *CachedResponse)
	Close() error
}

// HashKey generates a deterministic SHA-256 cache key including tenant_id for multi-tenant isolation.
func HashKey(tenantID, prompt, ragContext, modelHint string) string {
	h := sha256.New()
	h.Write([]byte(tenantID))
	h.Write([]byte("|"))
	h.Write([]byte(prompt))
	h.Write([]byte("|"))
	h.Write([]byte(ragContext))
	h.Write([]byte("|"))
	h.Write([]byte(modelHint))
	return "ai_cache:" + hex.EncodeToString(h.Sum(nil))
}

// ResponseCache provides Redis-backed caching.
type ResponseCache struct {
	client *redis.Client
	ttl    time.Duration
}

// NewResponseCache creates a new cache connected to the given Redis URL.
func NewResponseCache(ctx context.Context, redisURL string, ttlSeconds int) (*ResponseCache, error) {
	opts, err := redis.ParseURL(redisURL)
	if err != nil {
		return nil, fmt.Errorf("cache: parse redis url: %w", err)
	}

	client := redis.NewClient(opts)
	if err := client.Ping(ctx).Err(); err != nil {
		return nil, fmt.Errorf("cache: redis ping: %w", err)
	}

	return &ResponseCache{
		client: client,
		ttl:    time.Duration(ttlSeconds) * time.Second,
	}, nil
}

func (c *ResponseCache) Get(ctx context.Context, key string) *CachedResponse {
	data, err := c.client.Get(ctx, key).Bytes()
	if err != nil {
		return nil
	}

	var cached CachedResponse
	if err := json.Unmarshal(data, &cached); err != nil {
		log.Printf("cache: unmarshal error for key %s: %v", key, err)
		return nil
	}

	return &cached
}

func (c *ResponseCache) Set(ctx context.Context, key string, resp *CachedResponse) {
	data, err := json.Marshal(resp)
	if err != nil {
		log.Printf("cache: marshal error: %v", err)
		return
	}

	if err := c.client.Set(ctx, key, data, c.ttl).Err(); err != nil {
		log.Printf("cache: set error: %v", err)
	}
}

func (c *ResponseCache) Close() error {
	return c.client.Close()
}

// MemoryCache provides in-memory thread-safe caching for testing and local operation.
type MemoryCache struct {
	mu      sync.RWMutex
	storage map[string]memoryEntry
	ttl     time.Duration
}

type memoryEntry struct {
	response *CachedResponse
	expires  time.Time
}

func NewMemoryCache(ttl time.Duration) *MemoryCache {
	if ttl < time.Millisecond {
		ttl = 5 * time.Minute
	}
	return &MemoryCache{
		storage: make(map[string]memoryEntry),
		ttl:     ttl,
	}
}

func (m *MemoryCache) Get(ctx context.Context, key string) *CachedResponse {
	m.mu.RLock()
	defer m.mu.RUnlock()

	entry, exists := m.storage[key]
	if !exists {
		return nil
	}
	if time.Now().After(entry.expires) {
		return nil
	}
	return entry.response
}

func (m *MemoryCache) Set(ctx context.Context, key string, resp *CachedResponse) {
	m.mu.Lock()
	defer m.mu.Unlock()

	m.storage[key] = memoryEntry{
		response: resp,
		expires:  time.Now().Add(m.ttl),
	}
}

func (m *MemoryCache) Close() error {
	m.mu.Lock()
	defer m.mu.Unlock()
	m.storage = make(map[string]memoryEntry)
	return nil
}
