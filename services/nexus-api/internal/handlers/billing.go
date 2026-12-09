package handlers

import (
	"log"
	"net/http"
	"os"
	"strings"
	"time"

	"github.com/gin-gonic/gin"
)

// AIModelInfo describes a selectable AI model exposed to the frontend composer.
type AIModelInfo struct {
	ID            string `json:"id"`
	Name          string `json:"name"`
	Provider      string `json:"provider"`
	Badge         string `json:"badge"`
	Description   string `json:"description"`
	ContextWindow string `json:"context_window"`
	Default       bool   `json:"default"`
	Available     bool   `json:"available"`
}

// BillingPlanInfo represents a subscription tier from billing_plans.
type BillingPlanInfo struct {
	ID                       string `json:"id"`
	Name                     string `json:"name"`
	Description              string `json:"description"`
	AmountCents              int64  `json:"amount_cents"`
	Currency                 string `json:"currency"`
	BillingInterval          string `json:"billing_interval"`
	SeatLimit                int    `json:"seat_limit"`
	IncludedAITokens         int64  `json:"included_ai_tokens"`
	TokenOverageRateCents1K  int64  `json:"token_overage_rate_cents_per_1k"`
}

// ModelUsageBreakdown summarizes token consumption for one model.
type ModelUsageBreakdown struct {
	Model            string `json:"model"`
	PromptTokens     int64  `json:"prompt_tokens"`
	CompletionTokens int64  `json:"completion_tokens"`
	TotalTokens      int64  `json:"total_tokens"`
	RequestsCount    int64  `json:"requests_count"`
}

// RecentUsageEvent represents a single AI inference billing entry.
type RecentUsageEvent struct {
	ID               string    `json:"id"`
	Model            string    `json:"model"`
	PromptTokens     int64     `json:"prompt_tokens"`
	CompletionTokens int64     `json:"completion_tokens"`
	TotalTokens      int64     `json:"total_tokens"`
	CreatedAt        time.Time `json:"created_at"`
}

func defaultBillingPlans() []BillingPlanInfo {
	return []BillingPlanInfo{
		{
			ID:                      "free",
			Name:                    "Nexus Free Tier",
			Description:             "Free plan for small teams up to 5 seats",
			AmountCents:             0,
			Currency:                "USD",
			BillingInterval:         "month",
			SeatLimit:               5,
			IncludedAITokens:        10000,
			TokenOverageRateCents1K: 2,
		},
		{
			ID:                      "pro",
			Name:                    "Nexus Pro Tier",
			Description:             "Pro plan with 500k pooled AI tokens and priority support",
			AmountCents:             2000,
			Currency:                "USD",
			BillingInterval:         "month",
			SeatLimit:               100,
			IncludedAITokens:        500000,
			TokenOverageRateCents1K: 2,
		},
		{
			ID:                      "enterprise",
			Name:                    "Nexus Enterprise Tier",
			Description:             "Enterprise tier with custom quotas and dedicated SLA",
			AmountCents:             10000,
			Currency:                "USD",
			BillingInterval:         "month",
			SeatLimit:               10000,
			IncludedAITokens:        5000000,
			TokenOverageRateCents1K: 1,
		},
	}
}

// ListAIModels handles GET /api/ai/models.
func (h *Handler) ListAIModels(c *gin.Context) {
	defaultModel := strings.TrimSpace(os.Getenv("GROQ_MODEL"))
	if defaultModel == "" {
		defaultModel = "openai/gpt-oss-120b"
	}

	models := []AIModelInfo{
		{
			ID:            "openai/gpt-oss-120b",
			Name:          "GPT-OSS 120B",
			Provider:      "Groq",
			Badge:         "Reasoning",
			Description:   "Flagship 120B reasoning model · best overall quality",
			ContextWindow: "128K",
			Default:       defaultModel == "openai/gpt-oss-120b",
			Available:     true,
		},
		{
			ID:            "llama-3.3-70b-versatile",
			Name:          "Llama 3.3 70B",
			Provider:      "Groq",
			Badge:         "Balanced",
			Description:   "Fast, versatile general-purpose model",
			ContextWindow: "128K",
			Default:       defaultModel == "llama-3.3-70b-versatile",
			Available:     true,
		},
		{
			ID:            "llama-3.1-8b-instant",
			Name:          "Llama 3.1 8B Instant",
			Provider:      "Groq",
			Badge:         "Ultra-Fast",
			Description:   "Sub-second replies for quick questions",
			ContextWindow: "128K",
			Default:       defaultModel == "llama-3.1-8b-instant",
			Available:     true,
		},
		{
			ID:            "qwen/qwen3-32b",
			Name:          "Qwen3 32B",
			Provider:      "Groq",
			Badge:         "Code",
			Description:   "Strong coding, debugging, and structured output",
			ContextWindow: "128K",
			Default:       defaultModel == "qwen/qwen3-32b",
			Available:     true,
		},
		{
			ID:            "auto",
			Name:          "Auto Route",
			Provider:      "Nexus Router",
			Badge:         "Smart",
			Description:   "Automatically picks the best available model with fallback",
			ContextWindow: "128K",
			Default:       false,
			Available:     true,
		},
	}

	if strings.TrimSpace(os.Getenv("GEMINI_API_KEY")) != "" {
		models = append(models, AIModelInfo{
			ID:            "gemini-2.0-flash",
			Name:          "Gemini 2.0 Flash",
			Provider:      "Google",
			Badge:         "Fast",
			Description:   "Multimodal low-latency Google model",
			ContextWindow: "1M",
			Default:       false,
			Available:     true,
		})
	}
	if strings.TrimSpace(os.Getenv("OPENAI_API_KEY")) != "" {
		models = append(models, AIModelInfo{
			ID:            "gpt-4o-mini",
			Name:          "GPT-4o mini",
			Provider:      "OpenAI",
			Badge:         "Balanced",
			Description:   "Efficient OpenAI flagship model",
			ContextWindow: "128K",
			Default:       false,
			Available:     true,
		})
	}
	if strings.TrimSpace(os.Getenv("ANTHROPIC_API_KEY")) != "" {
		models = append(models, AIModelInfo{
			ID:            "claude-sonnet-4-20250514",
			Name:          "Claude Sonnet 4",
			Provider:      "Anthropic",
			Badge:         "Quality",
			Description:   "High-precision writing and software engineering",
			ContextWindow: "200K",
			Default:       false,
			Available:     true,
		})
	}

	c.JSON(http.StatusOK, gin.H{
		"default_model": defaultModel,
		"models":        models,
	})
}

// GetBillingSummary handles GET /api/billing/summary.
func (h *Handler) GetBillingSummary(c *gin.Context) {
	ctx := c.Request.Context()

	uid, err := getUserIDFromContext(c)
	if err != nil {
		c.JSON(http.StatusUnauthorized, gin.H{"error": "unauthorized"})
		return
	}

	now := time.Now().UTC()
	periodStart := time.Date(now.Year(), now.Month(), 1, 0, 0, 0, 0, time.UTC)
	periodEnd := periodStart.AddDate(0, 1, 0)

	plans := defaultBillingPlans()
	currentPlanID := "free"
	var tenantID string
	var seatsUsed int64 = 1
	var promptTokens, completionTokens, totalTokens, requestsCount int64
	byModel := make([]ModelUsageBreakdown, 0)
	recentEvents := make([]RecentUsageEvent, 0)

	if h.pool != nil {
		// 1. Load active billing plans from DB (falling back to defaults if empty)
		planRows, pErr := h.pool.Query(ctx, `
			SELECT id, name, COALESCE(description, ''), amount_cents, currency, billing_interval, seat_limit, included_ai_tokens, token_overage_rate_cents_per_1k
			FROM billing_plans
			WHERE is_active = TRUE
			ORDER BY amount_cents ASC
		`)
		if pErr == nil {
			dbPlans := make([]BillingPlanInfo, 0, 4)
			for planRows.Next() {
				var p BillingPlanInfo
				if scanErr := planRows.Scan(
					&p.ID, &p.Name, &p.Description, &p.AmountCents, &p.Currency,
					&p.BillingInterval, &p.SeatLimit, &p.IncludedAITokens, &p.TokenOverageRateCents1K,
				); scanErr == nil {
					dbPlans = append(dbPlans, p)
				}
			}
			planRows.Close()
			if len(dbPlans) > 0 {
				plans = dbPlans
			}
		}

		// 2. Resolve caller's primary tenant & plan
		_ = h.pool.QueryRow(ctx, `
			SELECT t.id::text, COALESCE(t.plan, 'free')
			FROM workspace_members wm
			JOIN workspaces w ON w.id = wm.workspace_id
			JOIN tenants t ON t.id = w.tenant_id
			WHERE wm.user_id = $1
			ORDER BY wm.joined_at ASC
			LIMIT 1
		`, uid).Scan(&tenantID, &currentPlanID)

		if tenantID != "" {
			// 3. Count active seats across tenant workspaces
			_ = h.pool.QueryRow(ctx, `
				SELECT COUNT(DISTINCT wm.user_id)
				FROM workspace_members wm
				JOIN workspaces w ON w.id = wm.workspace_id
				WHERE w.tenant_id = $1::uuid
			`, tenantID).Scan(&seatsUsed)
			if seatsUsed < 1 {
				seatsUsed = 1
			}

			// 4. Current-month AI token totals from ai_usage_events
			_ = h.pool.QueryRow(ctx, `
				SELECT
					COALESCE(SUM(prompt_tokens), 0),
					COALESCE(SUM(completion_tokens), 0),
					COALESCE(SUM(total_tokens), 0),
					COUNT(*)
				FROM ai_usage_events
				WHERE tenant_id = $1::uuid AND created_at >= $2
			`, tenantID, periodStart).Scan(&promptTokens, &completionTokens, &totalTokens, &requestsCount)

			// 5. Breakdown by model
			modelRows, mErr := h.pool.Query(ctx, `
				SELECT
					model,
					COALESCE(SUM(prompt_tokens), 0),
					COALESCE(SUM(completion_tokens), 0),
					COALESCE(SUM(total_tokens), 0),
					COUNT(*)
				FROM ai_usage_events
				WHERE tenant_id = $1::uuid AND created_at >= $2
				GROUP BY model
				ORDER BY SUM(total_tokens) DESC
			`, tenantID, periodStart)
			if mErr == nil {
				for modelRows.Next() {
					var m ModelUsageBreakdown
					if scanErr := modelRows.Scan(&m.Model, &m.PromptTokens, &m.CompletionTokens, &m.TotalTokens, &m.RequestsCount); scanErr == nil {
						byModel = append(byModel, m)
					}
				}
				modelRows.Close()
			}

			// 6. Recent 10 AI inference events
			evRows, eErr := h.pool.Query(ctx, `
				SELECT id::text, model, prompt_tokens, completion_tokens, total_tokens, created_at
				FROM ai_usage_events
				WHERE tenant_id = $1::uuid
				ORDER BY created_at DESC
				LIMIT 10
			`, tenantID)
			if eErr == nil {
				for evRows.Next() {
					var ev RecentUsageEvent
					if scanErr := evRows.Scan(&ev.ID, &ev.Model, &ev.PromptTokens, &ev.CompletionTokens, &ev.TotalTokens, &ev.CreatedAt); scanErr == nil {
						recentEvents = append(recentEvents, ev)
					}
				}
				evRows.Close()
			}
		}
	}

	currentPlan := plans[0]
	for _, p := range plans {
		if strings.EqualFold(p.ID, currentPlanID) {
			currentPlan = p
			break
		}
	}

	c.JSON(http.StatusOK, gin.H{
		"tenant_id":    tenantID,
		"current_plan": currentPlan,
		"usage": gin.H{
			"prompt_tokens":     promptTokens,
			"completion_tokens": completionTokens,
			"total_tokens":      totalTokens,
			"requests_count":    requestsCount,
			"period_start":      periodStart,
			"period_end":        periodEnd,
		},
		"seats": gin.H{
			"used":  seatsUsed,
			"limit": currentPlan.SeatLimit,
		},
		"by_model":      byModel,
		"recent_events": recentEvents,
		"plans":         plans,
	})
}

type updateBillingPlanRequest struct {
	PlanID string `json:"plan_id" binding:"required"`
}

// UpdateBillingPlan handles POST /api/billing/plan.
func (h *Handler) UpdateBillingPlan(c *gin.Context) {
	ctx := c.Request.Context()

	uid, err := getUserIDFromContext(c)
	if err != nil {
		c.JSON(http.StatusUnauthorized, gin.H{"error": "unauthorized"})
		return
	}

	var req updateBillingPlanRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "plan_id is required"})
		return
	}

	planID := strings.ToLower(strings.TrimSpace(req.PlanID))
	validPlans := map[string]bool{"free": true, "pro": true, "enterprise": true}
	if !validPlans[planID] {
		c.JSON(http.StatusBadRequest, gin.H{"error": "Invalid plan_id. Must be free, pro, or enterprise."})
		return
	}

	if h.pool != nil {
		var exists bool
		_ = h.pool.QueryRow(ctx, `SELECT EXISTS(SELECT 1 FROM billing_plans WHERE id = $1 AND is_active = TRUE)`, planID).Scan(&exists)
		if !exists {
			c.JSON(http.StatusBadRequest, gin.H{"error": "Selected plan is not active."})
			return
		}

		var tenantID string
		if qErr := h.pool.QueryRow(ctx, `
			SELECT t.id::text
			FROM workspace_members wm
			JOIN workspaces w ON w.id = wm.workspace_id
			JOIN tenants t ON t.id = w.tenant_id
			WHERE wm.user_id = $1
			ORDER BY wm.joined_at ASC
			LIMIT 1
		`, uid).Scan(&tenantID); qErr != nil || tenantID == "" {
			c.JSON(http.StatusNotFound, gin.H{"error": "No workspace tenant found for your account."})
			return
		}

		if _, updErr := h.pool.Exec(ctx, `UPDATE tenants SET plan = $1 WHERE id = $2::uuid`, planID, tenantID); updErr != nil {
			log.Printf("[billing] failed to update tenant %s plan to %s: %v", tenantID, planID, updErr)
			c.JSON(http.StatusInternalServerError, gin.H{"error": "Failed to update billing plan."})
			return
		}
	}

	c.JSON(http.StatusOK, gin.H{
		"success": true,
		"plan_id": planID,
		"message": "Plan updated successfully.",
	})
}
