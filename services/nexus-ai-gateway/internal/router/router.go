package router

import (
	"context"
	"fmt"
	"log"
	"strings"

	"github.com/sony/gobreaker/v2"

	"nexus/services/nexus-ai-gateway/internal/cache"
	"nexus/services/nexus-ai-gateway/internal/circuit"
	"nexus/services/nexus-ai-gateway/internal/config"
	"nexus/services/nexus-ai-gateway/internal/providers"
)

// FallbackChain defines the ordered list of providers to try for a given model hint.
type FallbackChain struct {
	Model    string             // Which model to request from this provider
	Provider providers.Provider // The LLM provider adapter
	Breaker  *gobreaker.CircuitBreaker[any]
}

// ModelRouter routes requests to the appropriate LLM provider based on model_hint,
// applies circuit breakers, checks the response cache, and handles fallback.
type ModelRouter struct {
	chains    map[string][]FallbackChain // model_hint → ordered list of (provider, model)
	providers map[string]FallbackChain   // provider name → available provider + circuit breaker
	cache     cache.Cache
}

// NewModelRouter constructs the router with providers, circuit breakers, and routing rules.
func NewModelRouter(cfg *config.Config, responseCache cache.Cache) *ModelRouter {
	// Initialize providers
	groq := providers.NewOpenAICompatProvider(cfg.Groq)
	gemini := providers.NewGeminiProvider(cfg.Gemini)
	openai := providers.NewOpenAICompatProvider(cfg.OpenAI)
	anthropic := providers.NewAnthropicProvider(cfg.Anthropic)
	deepseek := providers.NewOpenAICompatProvider(cfg.DeepSeek)

	// Create circuit breakers
	cbGroq := circuit.NewBreaker("groq", cfg.CBMaxFailures, cfg.CBTimeoutSec)
	cbGemini := circuit.NewBreaker("gemini", cfg.CBMaxFailures, cfg.CBTimeoutSec)
	cbOpenAI := circuit.NewBreaker("openai", cfg.CBMaxFailures, cfg.CBTimeoutSec)
	cbAnthropic := circuit.NewBreaker("anthropic", cfg.CBMaxFailures, cfg.CBTimeoutSec)
	cbDeepSeek := circuit.NewBreaker("deepseek", cfg.CBMaxFailures, cfg.CBTimeoutSec)

	groqModel := "llama-3.3-70b-versatile"
	if len(cfg.Groq.Models) > 0 && cfg.Groq.Models[0] != "" {
		groqModel = cfg.Groq.Models[0]
	}

	// Build fallback chains per model_hint (Groq prioritized)
	chains := map[string][]FallbackChain{
		// Default / "fast" — cheap and quick
		"": {
			{Model: groqModel, Provider: groq, Breaker: cbGroq},
			{Model: "gemini-2.0-flash", Provider: gemini, Breaker: cbGemini},
			{Model: "deepseek-chat", Provider: deepseek, Breaker: cbDeepSeek},
			{Model: "gpt-4o-mini", Provider: openai, Breaker: cbOpenAI},
		},
		"fast": {
			{Model: groqModel, Provider: groq, Breaker: cbGroq},
			{Model: "gemini-2.0-flash", Provider: gemini, Breaker: cbGemini},
			{Model: "deepseek-chat", Provider: deepseek, Breaker: cbDeepSeek},
			{Model: "gpt-4o-mini", Provider: openai, Breaker: cbOpenAI},
		},
		// "quality" — high reasoning
		"quality": {
			{Model: groqModel, Provider: groq, Breaker: cbGroq},
			{Model: "gemini-1.5-pro", Provider: gemini, Breaker: cbGemini},
			{Model: "claude-sonnet-4-20250514", Provider: anthropic, Breaker: cbAnthropic},
			{Model: "gpt-4o", Provider: openai, Breaker: cbOpenAI},
		},
		// "code" — specialized for code generation
		"code": {
			{Model: groqModel, Provider: groq, Breaker: cbGroq},
			{Model: "deepseek-coder", Provider: deepseek, Breaker: cbDeepSeek},
			{Model: "gpt-4o", Provider: openai, Breaker: cbOpenAI},
			{Model: "gemini-1.5-pro", Provider: gemini, Breaker: cbGemini},
		},
		// "summarize" — speed + cost optimized
		"summarize": {
			{Model: groqModel, Provider: groq, Breaker: cbGroq},
			{Model: "gemini-2.0-flash", Provider: gemini, Breaker: cbGemini},
			{Model: "claude-3-5-haiku-20241022", Provider: anthropic, Breaker: cbAnthropic},
		},
		// "enterprise" — safety-focused
		"enterprise": {
			{Model: groqModel, Provider: groq, Breaker: cbGroq},
			{Model: "claude-sonnet-4-20250514", Provider: anthropic, Breaker: cbAnthropic},
			{Model: "gpt-4o", Provider: openai, Breaker: cbOpenAI},
			{Model: "gemini-1.5-pro", Provider: gemini, Breaker: cbGemini},
		},
	}

	// Filter out unavailable providers
	for hint, chain := range chains {
		filtered := make([]FallbackChain, 0, len(chain))
		for _, fc := range chain {
			if fc.Provider.Available() {
				filtered = append(filtered, fc)
			}
		}
		chains[hint] = filtered
	}

	availableProviders := make(map[string]FallbackChain)
	for _, entry := range []FallbackChain{
		{Model: groqModel, Provider: groq, Breaker: cbGroq},
		{Model: "gemini-2.0-flash", Provider: gemini, Breaker: cbGemini},
		{Model: "gpt-4o-mini", Provider: openai, Breaker: cbOpenAI},
		{Model: "claude-sonnet-4-20250514", Provider: anthropic, Breaker: cbAnthropic},
		{Model: "deepseek-chat", Provider: deepseek, Breaker: cbDeepSeek},
	} {
		if entry.Provider.Available() {
			availableProviders[entry.Provider.Name()] = entry
		}
	}

	return &ModelRouter{
		chains:    chains,
		providers: availableProviders,
		cache:     responseCache,
	}
}

// resolveChain maps either a routing preset ("", "auto", "fast", "quality", "code", "summarize", "enterprise")
// or an explicit model ID (e.g. "openai/gpt-oss-120b", "llama-3.3-70b-versatile", "gemini-2.0-flash")
// to an ordered fallback chain of available providers.
func (r *ModelRouter) resolveChain(modelHint string) []FallbackChain {
	hint := strings.TrimSpace(modelHint)
	lower := strings.ToLower(hint)

	if lower == "" || lower == "auto" {
		return r.chains[""]
	}

	if chain, ok := r.chains[lower]; ok && len(chain) > 0 {
		return chain
	}

	// Explicit model ID routing — pick matching available provider first, then append default fallback chain
	var targetProvider string
	switch {
	case strings.HasPrefix(lower, "openai/gpt-oss") ||
		strings.HasPrefix(lower, "llama") ||
		strings.HasPrefix(lower, "qwen/") ||
		strings.HasPrefix(lower, "mixtral") ||
		strings.HasPrefix(lower, "gemma") ||
		strings.HasPrefix(lower, "meta-llama/"):
		targetProvider = "groq"
	case strings.HasPrefix(lower, "gemini"):
		targetProvider = "gemini"
	case strings.HasPrefix(lower, "claude"):
		targetProvider = "anthropic"
	case strings.HasPrefix(lower, "deepseek"):
		targetProvider = "deepseek"
	case strings.HasPrefix(lower, "gpt-") || strings.HasPrefix(lower, "o1") || strings.HasPrefix(lower, "o3") || strings.HasPrefix(lower, "o4"):
		targetProvider = "openai"
	}

	if targetProvider != "" && r.providers != nil {
		if base, ok := r.providers[targetProvider]; ok {
			chain := make([]FallbackChain, 0, 1+len(r.chains[""]))
			chain = append(chain, FallbackChain{
				Model:    hint,
				Provider: base.Provider,
				Breaker:  base.Breaker,
			})
			for _, fb := range r.chains[""] {
				if fb.Provider.Name() == targetProvider && fb.Model == hint {
					continue
				}
				chain = append(chain, fb)
			}
			return chain
		}
	}

	return r.chains[""]
}

// SetChainOverrides allows replacing fallback chains for unit/chaos testing.
func (r *ModelRouter) SetChainOverrides(chains map[string][]FallbackChain) {
	r.chains = chains
}

// Generate performs a non-streaming completion, trying each provider in the fallback chain.
// It checks the cache first and populates it on a miss.
func (r *ModelRouter) Generate(ctx context.Context, prompt, ragContext, modelHint, tenantID string) (*providers.CompletionResult, error) {
	// 1. Check cache
	cacheKey := cache.HashKey(tenantID, prompt, ragContext, modelHint)
	if r.cache != nil {
		if cached := r.cache.Get(ctx, cacheKey); cached != nil {
			log.Printf("[router] Cache HIT for tenant=%s hint=%s", tenantID, modelHint)
			return &providers.CompletionResult{
				Content:          cached.Content,
				Model:            cached.Model,
				PromptTokens:     cached.PromptTokens,
				CompletionTokens: cached.CompletionTokens,
				ReasoningTokens:  cached.ReasoningTokens,
			}, nil
		}
	}

	// 2. Get fallback chain
	chain := r.resolveChain(modelHint)
	if len(chain) == 0 {
		return nil, fmt.Errorf("no available providers for hint=%s", modelHint)
	}

	// 3. Try each provider in order
	var lastErr error
	for _, fc := range chain {
		if ctx.Err() != nil {
			return nil, ctx.Err()
		}

		log.Printf("[router] Trying %s/%s for tenant=%s", fc.Provider.Name(), fc.Model, tenantID)

		result, err := fc.Breaker.Execute(func() (any, error) {
			return fc.Provider.Generate(ctx, fc.Model, prompt, ragContext)
		})

		if err != nil {
			log.Printf("[router] %s/%s failed: %v", fc.Provider.Name(), fc.Model, err)
			lastErr = err
			continue
		}

		completionResult := result.(*providers.CompletionResult)

		// Populate cache
		if r.cache != nil {
			r.cache.Set(ctx, cacheKey, &cache.CachedResponse{
				Content:          completionResult.Content,
				Model:            completionResult.Model,
				PromptTokens:     completionResult.PromptTokens,
				CompletionTokens: completionResult.CompletionTokens,
				ReasoningTokens:  completionResult.ReasoningTokens,
			})
		}

		return completionResult, nil
	}

	return nil, fmt.Errorf("all providers failed for hint=%s: %w", modelHint, lastErr)
}

// StreamGenerate performs a streaming completion with pre-commit fallback.
// If a provider fails before emitting any chunks (e.g. 429 rate limit, 503 outage, circuit breaker open),
// the router catches the failure and immediately falls back to the next provider in the chain.
// Once chunks begin streaming to the client, the provider is committed.
func (r *ModelRouter) StreamGenerate(ctx context.Context, prompt, ragContext, modelHint, tenantID string, out chan<- providers.StreamChunk) error {
	defer close(out)

	chain := r.resolveChain(modelHint)
	if len(chain) == 0 {
		return fmt.Errorf("no available providers for hint=%s", modelHint)
	}

	var lastErr error
	for _, fc := range chain {
		if ctx.Err() != nil {
			return ctx.Err()
		}

		log.Printf("[router] Stream: trying %s/%s for tenant=%s", fc.Provider.Name(), fc.Model, tenantID)

		var committed bool

		_, err := fc.Breaker.Execute(func() (any, error) {
			provCtx, provCancel := context.WithCancel(ctx)
			defer provCancel()

			provChan := make(chan providers.StreamChunk, 16)
			provErrChan := make(chan error, 1)

			go func() {
				provErrChan <- fc.Provider.StreamGenerate(provCtx, fc.Model, prompt, ragContext, provChan)
			}()

			// Wait for first chunk or error
			select {
			case <-ctx.Done():
				return nil, ctx.Err()

			case err := <-provErrChan:
				if err != nil {
					return nil, err
				}
				// Provider completed immediately without error. Drain remaining chunks if any.
				for chunk := range provChan {
					committed = true
					select {
					case out <- chunk:
					case <-ctx.Done():
						return nil, ctx.Err()
					}
				}
				return nil, nil

			case chunk, ok := <-provChan:
				if !ok {
					// Channel closed without any chunks, check error channel
					err := <-provErrChan
					return nil, err
				}

				// First chunk received: commit to this provider
				committed = true

				select {
				case out <- chunk:
				case <-ctx.Done():
					return nil, ctx.Err()
				}

				// Forward all subsequent chunks
				for chunk := range provChan {
					select {
					case out <- chunk:
					case <-ctx.Done():
						return nil, ctx.Err()
					}
				}

				// Wait for provider completion
				return nil, <-provErrChan
			}
		})

		if err != nil {
			log.Printf("[router] Stream: %s/%s failed: %v", fc.Provider.Name(), fc.Model, err)
			lastErr = err

			if ctx.Err() != nil {
				// Context was canceled by caller; abort immediately without failing over
				return ctx.Err()
			}

			if committed {
				// We already streamed partial data to the client, cannot cleanly fallback to another model
				return fmt.Errorf("stream interrupted from %s: %w", fc.Provider.Name(), err)
			}

			// Pre-commit failure: retry with the next provider in chain
			continue
		}

		// Stream succeeded
		return nil
	}

	return fmt.Errorf("stream: all providers failed for hint=%s: %w", modelHint, lastErr)
}
