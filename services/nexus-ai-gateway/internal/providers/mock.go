package providers

import (
	"context"
	"errors"
	"sync"
	"sync/atomic"
	"time"
)

var (
	ErrMockRateLimited = errors.New("status 429: rate limited by upstream mock provider")
	ErrMockServerDown  = errors.New("status 503: mock service unavailable")
)

// MockProvider is an in-memory LLM provider for testing routing, fallback, and streaming.
type MockProvider struct {
	name          string
	models        []string
	available     bool
	generateFunc  func(ctx context.Context, model, prompt, ragContext string) (*CompletionResult, error)
	streamFunc    func(ctx context.Context, model, prompt, ragContext string, out chan<- StreamChunk) error

	mu            sync.Mutex
	CallCount     int64
	StreamCount   int64
	FailCountdown int64 // If > 0, decrement and fail until 0
}

func NewMockProvider(name string, models []string) *MockProvider {
	return &MockProvider{
		name:      name,
		models:    models,
		available: true,
	}
}

func (m *MockProvider) Name() string { return m.name }

func (m *MockProvider) DefaultModel() string {
	if len(m.models) > 0 {
		return m.models[0]
	}
	return "mock-model"
}

func (m *MockProvider) Available() bool { return m.available }
func (m *MockProvider) SetAvailable(avail bool) { m.available = avail }

func (m *MockProvider) SupportsModel(model string) bool {
	for _, supported := range m.models {
		if supported == model {
			return true
		}
	}
	return false
}

func (m *MockProvider) SetGenerateFunc(fn func(ctx context.Context, model, prompt, ragContext string) (*CompletionResult, error)) {
	m.mu.Lock()
	defer m.mu.Unlock()
	m.generateFunc = fn
}

func (m *MockProvider) SetStreamFunc(fn func(ctx context.Context, model, prompt, ragContext string, out chan<- StreamChunk) error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	m.streamFunc = fn
}

func (m *MockProvider) Generate(ctx context.Context, model, prompt, ragContext string) (*CompletionResult, error) {
	atomic.AddInt64(&m.CallCount, 1)

	m.mu.Lock()
	fn := m.generateFunc
	failCount := m.FailCountdown
	if failCount > 0 {
		m.FailCountdown--
	}
	m.mu.Unlock()

	if failCount > 0 {
		return nil, ErrMockRateLimited
	}

	if fn != nil {
		return fn(ctx, model, prompt, ragContext)
	}

	return &CompletionResult{
		Content:          "Mock response for " + prompt,
		Model:            model,
		PromptTokens:     15,
		CompletionTokens: 25,
		ReasoningTokens:  10,
	}, nil
}

func (m *MockProvider) StreamGenerate(ctx context.Context, model, prompt, ragContext string, out chan<- StreamChunk) error {
	defer close(out)
	atomic.AddInt64(&m.StreamCount, 1)

	m.mu.Lock()
	fn := m.streamFunc
	failCount := m.FailCountdown
	if failCount > 0 {
		m.FailCountdown--
	}
	m.mu.Unlock()

	if failCount > 0 {
		return ErrMockRateLimited
	}

	if fn != nil {
		return fn(ctx, model, prompt, ragContext, out)
	}

	// Default streaming behavior: emit 3 tokens then finalize
	tokens := []string{"Hello", " from ", "mock!"}
	for _, tok := range tokens {
		select {
		case <-ctx.Done():
			return ctx.Err()
		case out <- StreamChunk{
			Delta: tok,
			Model: model,
		}:
			time.Sleep(2 * time.Millisecond)
		}
	}

	select {
	case <-ctx.Done():
		return ctx.Err()
	case out <- StreamChunk{
		IsFinal:          true,
		Model:            model,
		PromptTokens:     10,
		CompletionTokens: 30,
		ReasoningTokens:  12,
	}:
	}

	return nil
}
