import apiClient from "./client"

export interface AIModelOption {
  id: string
  name: string
  provider: string
  badge: string
  description: string
  context_window: string
  default: boolean
  available: boolean
}

export interface BillingPlan {
  id: string
  name: string
  description: string
  amount_cents: number
  currency: string
  billing_interval: string
  seat_limit: number
  included_ai_tokens: number
  token_overage_rate_cents_per_1k: number
}

export interface ModelUsageStat {
  model: string
  prompt_tokens: number
  completion_tokens: number
  total_tokens: number
  requests_count: number
}

export interface RecentUsageItem {
  id: string
  model: string
  prompt_tokens: number
  completion_tokens: number
  total_tokens: number
  created_at: string
}

export interface BillingSummary {
  tenant_id: string
  current_plan: BillingPlan
  usage: {
    prompt_tokens: number
    completion_tokens: number
    total_tokens: number
    requests_count: number
    period_start: string
    period_end: string
  }
  seats: {
    used: number
    limit: number
  }
  by_model: ModelUsageStat[]
  recent_events: RecentUsageItem[]
  plans: BillingPlan[]
}

export async function getAiModels(): Promise<{ default_model: string; models: AIModelOption[] }> {
  const res = await apiClient.get("/api/ai/models")
  return res.data
}

export async function getBillingSummary(): Promise<BillingSummary> {
  const res = await apiClient.get("/api/billing/summary")
  return res.data
}

export async function updateBillingPlan(planId: string): Promise<{ success: boolean; plan_id: string; message: string }> {
  const res = await apiClient.post("/api/billing/plan", { plan_id: planId })
  return res.data
}
