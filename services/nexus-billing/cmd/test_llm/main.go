package main

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"log"
	"net/http"
	"os"
	"time"

	"github.com/google/uuid"
	"google.golang.org/grpc"
	"google.golang.org/grpc/credentials/insecure"

	pb "nexus/services/nexus-billing/pkg/pb/billing"
)

type LLMResult struct {
	Provider         string `json:"provider"`
	Model            string `json:"model"`
	Prompt           string `json:"prompt"`
	Response         string `json:"response"`
	PromptTokens     int64  `json:"prompt_tokens"`
	CompletionTokens int64  `json:"completion_tokens"`
	ReasoningTokens  int64  `json:"reasoning_tokens"`
	TotalTokens      int64  `json:"total_tokens"`
	LatencyMs        int64  `json:"latency_ms"`
	BillingReported  bool   `json:"billing_reported"`
	Error            string `json:"error,omitempty"`
}

type OpenAIChatMessage struct {
	Role    string `json:"role"`
	Content string `json:"content"`
}

type OpenAIChatRequest struct {
	Model    string              `json:"model"`
	Messages []OpenAIChatMessage `json:"messages"`
}

type OpenAIChatResponse struct {
	Choices []struct {
		Message struct {
			Content string `json:"content"`
		} `json:"message"`
	} `json:"choices"`
	Usage struct {
		PromptTokens            int64 `json:"prompt_tokens"`
		CompletionTokens        int64 `json:"completion_tokens"`
		TotalTokens             int64 `json:"total_tokens"`
		CompletionTokensDetails *struct {
			ReasoningTokens int64 `json:"reasoning_tokens"`
		} `json:"completion_tokens_details,omitempty"`
	} `json:"usage"`
	Error *struct {
		Message string `json:"message"`
	} `json:"error,omitempty"`
}

func queryOpenAICompatible(url, apiKey, model, prompt string) (*LLMResult, error) {
	start := time.Now()
	reqBody := OpenAIChatRequest{
		Model: model,
		Messages: []OpenAIChatMessage{
			{Role: "user", Content: prompt},
		},
	}
	data, err := json.Marshal(reqBody)
	if err != nil {
		return nil, err
	}

	req, err := http.NewRequest(http.MethodPost, url, bytes.NewReader(data))
	if err != nil {
		return nil, err
	}
	req.Header.Set("Content-Type", "application/json")
	if apiKey != "" {
		req.Header.Set("Authorization", "Bearer "+apiKey)
	}

	client := &http.Client{Timeout: 60 * time.Second}
	resp, err := client.Do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()

	bodyBytes, err := io.ReadAll(resp.Body)
	if err != nil {
		return nil, err
	}

	latency := time.Since(start).Milliseconds()

	var chatResp OpenAIChatResponse
	if err := json.Unmarshal(bodyBytes, &chatResp); err != nil {
		return nil, fmt.Errorf("json parse error: %w (body: %s)", err, string(bodyBytes))
	}

	if chatResp.Error != nil && chatResp.Error.Message != "" {
		return &LLMResult{
			Model:     model,
			Prompt:    prompt,
			LatencyMs: latency,
			Error:     chatResp.Error.Message,
		}, nil
	}

	if len(chatResp.Choices) == 0 {
		return nil, fmt.Errorf("no choices returned (body: %s)", string(bodyBytes))
	}

	pTokens := chatResp.Usage.PromptTokens
	cTokens := chatResp.Usage.CompletionTokens
	tTokens := chatResp.Usage.TotalTokens
	var rTokens int64 = 0
	if chatResp.Usage.CompletionTokensDetails != nil {
		rTokens = chatResp.Usage.CompletionTokensDetails.ReasoningTokens
	}
	if tTokens == 0 {
		tTokens = pTokens + cTokens
	}
	// Fallback token estimation if provider returns 0 tokens
	if tTokens == 0 {
		pTokens = int64(len(prompt) / 4)
		if pTokens == 0 {
			pTokens = 1
		}
		cTokens = int64(len(chatResp.Choices[0].Message.Content) / 4)
		if cTokens == 0 {
			cTokens = 1
		}
		tTokens = pTokens + cTokens
	}

	return &LLMResult{
		Model:            model,
		Prompt:           prompt,
		Response:         chatResp.Choices[0].Message.Content,
		PromptTokens:     pTokens,
		CompletionTokens: cTokens,
		ReasoningTokens:  rTokens,
		TotalTokens:      tTokens,
		LatencyMs:        latency,
	}, nil
}

func main() {
	billingGRPCAddr := "localhost:50053"
	tenantID := "tenant_llm_eval_" + uuid.New().String()[:8]

	log.Printf("Connecting to Nexus-Billing gRPC at %s...", billingGRPCAddr)
	conn, err := grpc.NewClient(billingGRPCAddr, grpc.WithTransportCredentials(insecure.NewCredentials()))
	if err != nil {
		log.Fatalf("Failed to connect to billing service: %v", err)
	}
	defer conn.Close()

	billingClient := pb.NewBillingServiceClient(conn)
	ctx := context.Background()

	// Initial Quota Check
	log.Printf("Checking initial quota for tenant: %s", tenantID)
	initQuota, err := billingClient.CheckQuota(ctx, &pb.CheckQuotaRequest{
		TenantId:        tenantID,
		Feature:         "ai_inference",
		RequestedAmount: 100,
	})
	if err != nil {
		log.Fatalf("Initial CheckQuota failed: %v", err)
	}
	log.Printf("Initial Quota Status: Allowed=%v, Plan=%s, Limit=%d, Used=%d",
		initQuota.Allowed, initQuota.PlanId, initQuota.QuotaLimit, initQuota.QuotaUsed)

	groqAPIKey := os.Getenv("GROQ_API_KEY")

	tests := []struct {
		provider string
		url      string
		apiKey   string
		model    string
		prompt   string
	}{
		{
			provider: "Ollama",
			url:      "http://localhost:11434/v1/chat/completions",
			apiKey:   "ollama",
			model:    "llama3.1:latest",
			prompt:   "Explain the core purpose of software billing idempotency in two concise sentences.",
		},
		{
			provider: "Ollama",
			url:      "http://localhost:11434/v1/chat/completions",
			apiKey:   "ollama",
			model:    "gemma4:31b-cloud",
			prompt:   "What are the benefits of double-entry bookkeeping for SaaS billing? Answer in two sentences.",
		},
		{
			provider: "Groq",
			url:      "https://api.groq.com/openai/v1/chat/completions",
			apiKey:   groqAPIKey,
			model:    "qwen/qwen3.8-27b",
			prompt:   "Explain how circuit breakers protect microservices during payment gateway outages in two concise sentences.",
		},
	}

	results := make([]*LLMResult, 0)
	var cumulativeTokensReported int64 = 0

	fmt.Println("\n=======================================================")
	fmt.Println("🚀 RUNNING END-TO-END LLM INFERENCE & BILLING TEST")
	fmt.Println("=======================================================")

	for i, t := range tests {
		if t.apiKey == "" {
			log.Printf("Skipping %s (%s): API key not set in environment", t.provider, t.model)
			continue
		}
		fmt.Printf("\n[%d/%d] Querying Provider: %s | Model: %s\n", i+1, len(tests), t.provider, t.model)
		res, err := queryOpenAICompatible(t.url, t.apiKey, t.model, t.prompt)
		if err != nil {
			fmt.Printf("❌ Query failed: %v\n", err)
			continue
		}
		res.Provider = t.provider

		if res.Error != "" {
			fmt.Printf("⚠️ Model returned error: %s\n", res.Error)
			// If gemma4:31b-cloud requires cloud credits, test with local gemma as fallback
			if t.model == "gemma4:31b-cloud" {
				fmt.Printf("🔄 Testing with local Ollama model gemma4:e2b-it-q4_K_M as local fallback...\n")
				fallbackRes, fbErr := queryOpenAICompatible(t.url, t.apiKey, "gemma4:e2b-it-q4_K_M", t.prompt)
				if fbErr == nil && fallbackRes.Error == "" {
					fallbackRes.Provider = "Ollama (local fallback for " + t.model + ")"
					res = fallbackRes
				}
			}
		}

		if res.Error == "" {
			fmt.Printf("✅ Response (%d ms):\n\"%s\"\n", res.LatencyMs, res.Response)
			fmt.Printf("📊 Tokens - Prompt: %d | Completion: %d | Total: %d\n",
				res.PromptTokens, res.CompletionTokens, res.TotalTokens)

			// Report to Billing Service
			eventID := fmt.Sprintf("evt_%s_%d", res.Model, time.Now().UnixNano())
			reportResp, bErr := billingClient.ReportUsage(ctx, &pb.ReportUsageRequest{
				TenantId:         tenantID,
				Tokens:           res.TotalTokens,
				EventId:          eventID,
				ServiceName:      "ai-worker-" + res.Provider,
				Model:            res.Model,
				PromptTokens:     res.PromptTokens,
				CompletionTokens: res.CompletionTokens,
				ReasoningTokens:  res.ReasoningTokens,
				TimestampUnix:    time.Now().Unix(),
			})
			if bErr != nil {
				fmt.Printf("❌ Failed to report tokens to Billing Service: %v\n", bErr)
			} else {
				res.BillingReported = true
				cumulativeTokensReported += res.TotalTokens
				fmt.Printf("💳 Billing Service Reported: Success=%v | PeriodTokens=%d | QuotaRemaining=%d\n",
					reportResp.Success, reportResp.CurrentPeriodTokens, reportResp.QuotaRemaining)
			}
		}

		results = append(results, res)
	}

	// Verify Tenant Cumulative Usage in Billing Service
	fmt.Println("\n=======================================================")
	fmt.Println("📈 VERIFYING TENANT USAGE IN BILLING SERVICE")
	fmt.Println("=======================================================")

	usageResp, err := billingClient.GetTenantUsage(ctx, &pb.GetTenantUsageRequest{
		TenantId: tenantID,
	})
	if err != nil {
		log.Fatalf("Failed to query tenant usage from billing: %v", err)
	}

	fmt.Printf("Tenant ID:                 %s\n", usageResp.TenantId)
	fmt.Printf("Plan ID:                   %s\n", usageResp.PlanId)
	fmt.Printf("Status:                    %s\n", usageResp.Status)
	fmt.Printf("Tokens Metered in Billing: %d\n", usageResp.TokensUsed)
	fmt.Printf("Tokens Reported by LLMs:   %d\n", cumulativeTokensReported)
	fmt.Printf("Tokens Limit:              %d\n", usageResp.TokensLimit)
	fmt.Printf("Estimated Overage (cents): %d\n", usageResp.EstimatedOverageCents)

	if usageResp.TokensUsed != cumulativeTokensReported {
		fmt.Printf("⚠️ DISCREPANCY: Metered tokens (%d) != Cumulative LLM tokens (%d)\n",
			usageResp.TokensUsed, cumulativeTokensReported)
	} else {
		fmt.Printf("🎯 PERFECT MATCH: Billing Service successfully and accurately metered all %d tokens!\n",
			usageResp.TokensUsed)
	}

	// Final Quota Check after Usage
	finalQuota, err := billingClient.CheckQuota(ctx, &pb.CheckQuotaRequest{
		TenantId:        tenantID,
		Feature:         "ai_inference",
		RequestedAmount: 50,
	})
	if err == nil {
		fmt.Printf("Final Quota Status: Allowed=%v, Plan=%s, Limit=%d, Used=%d\n",
			finalQuota.Allowed, finalQuota.PlanId, finalQuota.QuotaLimit, finalQuota.QuotaUsed)
	}

	fmt.Println("\n=======================================================")
	fmt.Println("✨ TEST SUMMARY RESULTS")
	fmt.Println("=======================================================")
	for _, r := range results {
		status := "✅ SUCCESS"
		if r.Error != "" {
			status = "⚠️ ERROR: " + r.Error
		}
		fmt.Printf("- [%s] Model: %-25s | Tokens: %-4d | Latency: %-4d ms | Status: %s\n",
			r.Provider, r.Model, r.TotalTokens, r.LatencyMs, status)
	}
}
