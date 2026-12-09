import { useState, useEffect, useCallback } from "react"
import { useNavigate, useSearchParams } from "react-router-dom"
import { useAuthStore } from "../stores/authStore"
import { useThemeStore } from "../stores/themeStore"
import { useWorkspace } from "../context/WorkspaceContext"
import { getProfile, updateProfile, deleteAccount, extractApiError } from "../api/auth"
import { getBillingSummary, updateBillingPlan, type BillingSummary } from "../api/billing"
import { getImageUrl } from "../api/config"
import {
  ArrowLeft,
  Key,
  CreditCard,
  Lock,
  Bell,
  Palette,
  Shield,
  LogOut,
  Check,
  Cpu,
  Users,
  Sparkles,
  RefreshCw,
  Loader2,
  AlertCircle,
} from "lucide-react"
import Card from "../components/ui/Card"
import NexusAvatar from "../components/ui/NexusAvatar"
import NexusButton from "../components/ui/NexusButton"
import NexusBadge from "../components/ui/NexusBadge"
import IconButton from "../components/ui/IconButton"
import Switch from "../components/ui/Switch"
import Modal from "../components/Modal"

type Section = "account" | "billing" | "privacy" | "notifications" | "appearance"

const VALID_SECTIONS: Section[] = ["account", "billing", "privacy", "notifications", "appearance"]

function formatTokens(count: number): string {
  if (!Number.isFinite(count) || count <= 0) return "0"
  if (count >= 1_000_000) {
    const val = count / 1_000_000
    return `${val % 1 === 0 ? val.toFixed(0) : val.toFixed(1)}M`
  }
  if (count >= 1_000) {
    const val = count / 1_000
    return `${val % 1 === 0 ? val.toFixed(0) : val.toFixed(1)}K`
  }
  return count.toLocaleString()
}

function formatPriceDollars(cents: number): string {
  if (!Number.isFinite(cents) || cents <= 0) return "$0"
  const dollars = cents / 100
  return dollars % 1 === 0 ? `$${dollars.toFixed(0)}` : `$${dollars.toFixed(2)}`
}

function formatOverageRate(centsPer1k: number): string {
  if (!Number.isFinite(centsPer1k) || centsPer1k <= 0) return "Included quota cap"
  return `$${(centsPer1k / 100).toFixed(2)} / 1K overage tokens`
}

function formatPeriodRange(startIso?: string, endIso?: string): string {
  if (!startIso || !endIso) return "Current billing cycle"
  try {
    const start = new Date(startIso)
    const end = new Date(endIso)
    if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) {
      return "Current billing cycle"
    }
    const fmt = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric" })
    const yearFmt = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric" })
    return `${fmt.format(start)} – ${yearFmt.format(end)}`
  } catch {
    return "Current billing cycle"
  }
}

export default function Settings() {
  const { logout, token } = useAuthStore()
  const { username } = useWorkspace()
  const { theme, setTheme } = useThemeStore()
  const navigate = useNavigate()
  const [searchParams, setSearchParams] = useSearchParams()

  const tabParam = searchParams.get("tab") as Section | null
  const activeSection: Section =
    tabParam && VALID_SECTIONS.includes(tabParam) ? tabParam : "account"

  const [isPrivate, setIsPrivate] = useState(false)
  const [showDeleteModal, setShowDeleteModal] = useState(false)
  const [profileImage, setProfileImage] = useState<string | null>(null)
  const [savingPrivacy, setSavingPrivacy] = useState(false)
  const [privacyUpdatedMessage, setPrivacyUpdatedMessage] = useState(false)

  // Billing & usage state
  const [billing, setBilling] = useState<BillingSummary | null>(null)
  const [billingRefreshing, setBillingRefreshing] = useState(false)
  const [billingError, setBillingError] = useState<string | null>(null)
  const [updatingPlanId, setUpdatingPlanId] = useState<string | null>(null)
  const [billingNotice, setBillingNotice] = useState<string | null>(null)

  const [notifications, setNotifications] = useState({
    mentions: true,
    directMessages: true,
    groupInvites: true,
  })

  const handleSelectSection = (section: Section) => {
    if (section === "account") {
      setSearchParams({}, { replace: true })
    } else {
      setSearchParams({ tab: section }, { replace: true })
    }
  }

  useEffect(() => {
    document.title =
      activeSection === "billing" ? "Billing & Usage — Nexus Chat" : "Settings — Nexus Chat"
  }, [activeSection])

  useEffect(() => {
    if (token) {
      getProfile()
        .then((data) => {
          if (data.is_private !== undefined) setIsPrivate(data.is_private)
          if (data.profile_image) setProfileImage(data.profile_image)
        })
        .catch(console.error)
    }
  }, [token])

  const loadBillingSummary = useCallback(async () => {
    if (!token) return
    setBillingRefreshing(true)
    setBillingError(null)
    try {
      const data = await getBillingSummary()
      setBilling(data)
    } catch (err) {
      setBillingError(extractApiError(err, "Failed to load billing summary."))
    } finally {
      setBillingRefreshing(false)
    }
  }, [token])

  useEffect(() => {
    if (activeSection !== "billing" || !token) return
    let active = true
    getBillingSummary()
      .then((data) => {
        if (active) {
          setBilling(data)
          setBillingError(null)
        }
      })
      .catch((err) => {
        if (active) {
          setBillingError(extractApiError(err, "Failed to load billing summary."))
        }
      })
    return () => {
      active = false
    }
  }, [activeSection, token])

  const billingLoading = billingRefreshing || (activeSection === "billing" && Boolean(token) && !billing && !billingError)

  const handlePlanChange = async (planId: string) => {
    if (updatingPlanId || billing?.current_plan.id === planId) return
    setUpdatingPlanId(planId)
    setBillingError(null)
    setBillingNotice(null)
    try {
      const res = await updateBillingPlan(planId)
      setBillingNotice(res.message || "Workspace plan updated.")
      await loadBillingSummary()
    } catch (err) {
      setBillingError(extractApiError(err, "Failed to update workspace plan."))
    } finally {
      setUpdatingPlanId(null)
    }
  }

  const handlePrivacyToggle = async (checked: boolean) => {
    setIsPrivate(checked)
    setSavingPrivacy(true)
    try {
      await updateProfile(undefined, undefined, undefined, undefined, checked)
      setPrivacyUpdatedMessage(true)
      setTimeout(() => setPrivacyUpdatedMessage(false), 3000)
    } catch (err) {
      console.error("Failed to update privacy", err)
      setIsPrivate(!checked)
    } finally {
      setSavingPrivacy(false)
    }
  }

  const menuItems: { id: Section; icon: typeof Key; label: string }[] = [
    { id: "account", icon: Key, label: "Account" },
    { id: "billing", icon: CreditCard, label: "Billing & Usage" },
    { id: "privacy", icon: Lock, label: "Privacy" },
    { id: "notifications", icon: Bell, label: "Notifications" },
    { id: "appearance", icon: Palette, label: "Appearance" },
  ]

  return (
    <div className="min-h-screen bg-nexus-bg text-nexus-text flex flex-col md:flex-row">
      {/* Left navigation */}
      <aside className="w-full md:w-[220px] flex flex-col border-b md:border-b-0 md:border-r border-nexus-border bg-nexus-sidebar shrink-0">
        <div className="h-12 flex items-center px-3 border-b border-nexus-border gap-2 shrink-0">
          <IconButton label="Back to chat" size="sm" onClick={() => navigate("/chat")}>
            <ArrowLeft className="w-4 h-4" />
          </IconButton>
          <h1 className="text-[15px] font-semibold text-nexus-text">Settings</h1>
        </div>

        <nav aria-label="Settings sections" className="flex-1 p-2 space-y-0.5">
          {menuItems.map((item) => {
            const Icon = item.icon
            const isActive = activeSection === item.id
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => handleSelectSection(item.id)}
                className={`w-full h-8 px-2 rounded-md text-[13px] flex items-center gap-2 transition-colors text-left ${
                  isActive
                    ? "bg-nexus-hover text-nexus-text font-medium"
                    : "text-nexus-muted hover:bg-nexus-hover hover:text-nexus-text"
                }`}
              >
                <Icon className="w-4 h-4 shrink-0" />
                <span>{item.label}</span>
              </button>
            )
          })}
        </nav>

        <div className="p-2 border-t border-nexus-border space-y-1 shrink-0">
          <button
            type="button"
            onClick={() => navigate("/profile")}
            className="w-full h-9 px-2 rounded-md hover:bg-nexus-hover transition-colors flex items-center gap-2 text-left"
          >
            <NexusAvatar
              src={profileImage ? getImageUrl(profileImage) : undefined}
              name={username || "User"}
              size="xs"
            />
            <span className="text-[13px] font-medium text-nexus-text truncate">
              {username || "Profile"}
            </span>
          </button>

          <NexusButton
            variant="ghost"
            className="w-full justify-start text-nexus-danger hover:text-nexus-danger hover:bg-nexus-danger/10"
            onClick={() => {
              logout()
              navigate("/login")
            }}
          >
            <LogOut className="w-4 h-4" />
            Log out
          </NexusButton>
        </div>
      </aside>

      {/* Main content */}
      <main id="main-content" className="flex-1 overflow-y-auto scrollbar-thin">
        <div className={`${activeSection === "billing" ? "max-w-3xl" : "max-w-2xl"} px-6 md:px-8 py-8`}>
          {activeSection === "account" && (
            <div>
              <h2 className="text-xl font-semibold text-nexus-text mb-1">Account Settings</h2>
              <p className="text-sm text-nexus-muted mb-6">
                Manage your visibility and account lifecycle.
              </p>

              <Card className="divide-y divide-nexus-border">
                <div className="flex items-center justify-between gap-6 px-4 py-3.5">
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="text-sm font-medium text-nexus-text">Private Account</span>
                      <NexusBadge variant="outline">
                        {isPrivate ? "Hidden Mode" : "Public Mode"}
                      </NexusBadge>
                    </div>
                    <p className="text-[13px] text-nexus-muted mt-0.5 leading-relaxed">
                      Hide your username in chats (displayed as{" "}
                      <span className="font-mono text-nexus-text">User-XXXX</span> to other members).
                      Nexus AI still retains your identity for context.
                    </p>
                    {privacyUpdatedMessage && (
                      <p className="mt-2 flex items-center gap-1.5 text-xs text-nexus-success">
                        <Check className="w-3.5 h-3.5 shrink-0" />
                        <span>Privacy preferences saved.</span>
                      </p>
                    )}
                    {savingPrivacy && (
                      <p className="mt-2 text-xs text-nexus-muted">Updating privacy settings...</p>
                    )}
                  </div>

                  <Switch
                    checked={isPrivate}
                    onChange={handlePrivacyToggle}
                    label="Toggle Private Account mode"
                  />
                </div>
              </Card>

              {/* Danger Zone */}
              <Card className="mt-6 border-nexus-danger/30 divide-y divide-nexus-border">
                <div className="flex items-center justify-between gap-6 px-4 py-3.5">
                  <div>
                    <h3 className="text-sm font-semibold text-nexus-danger">Danger zone</h3>
                    <p className="text-[13px] text-nexus-muted mt-0.5 leading-relaxed">
                      Permanently delete your account and all associated workspace data, messages, and memories.
                    </p>
                  </div>
                  <NexusButton
                    variant="danger"
                    size="sm"
                    onClick={() => setShowDeleteModal(true)}
                    className="shrink-0"
                  >
                    Delete Account
                  </NexusButton>
                </div>
              </Card>
            </div>
          )}

          {activeSection === "billing" && (
            <div className="space-y-6">
              <div className="flex items-start justify-between gap-4">
                <div>
                  <h2 className="text-xl font-semibold text-nexus-text mb-1">Billing & Usage</h2>
                  <p className="text-sm text-nexus-muted">
                    Track monthly AI token consumption, workspace seats, and manage your plan.
                  </p>
                </div>
                <NexusButton
                  variant="secondary"
                  size="sm"
                  onClick={() => void loadBillingSummary()}
                  disabled={billingLoading}
                  className="shrink-0"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${billingLoading ? "animate-spin" : ""}`} />
                  Refresh
                </NexusButton>
              </div>

              {billingError && (
                <div
                  role="alert"
                  className="flex items-center gap-2.5 rounded-lg border border-nexus-danger/30 bg-nexus-danger/10 px-3.5 py-2.5 text-[13px] text-nexus-danger"
                >
                  <AlertCircle className="w-4 h-4 shrink-0" />
                  <span>{billingError}</span>
                </div>
              )}

              {billingNotice && (
                <div
                  role="status"
                  className="flex items-center gap-2.5 rounded-lg border border-nexus-success/30 bg-nexus-success/10 px-3.5 py-2.5 text-[13px] text-nexus-success"
                >
                  <Check className="w-4 h-4 shrink-0" />
                  <span>{billingNotice}</span>
                </div>
              )}

              {billingLoading && !billing ? (
                <div className="space-y-4">
                  <Card className="p-5 animate-pulse space-y-4">
                    <div className="h-5 w-40 rounded bg-nexus-surface" />
                    <div className="h-2.5 w-full rounded-full bg-nexus-surface" />
                    <div className="grid grid-cols-3 gap-3 pt-2">
                      <div className="h-12 rounded bg-nexus-surface" />
                      <div className="h-12 rounded bg-nexus-surface" />
                      <div className="h-12 rounded bg-nexus-surface" />
                    </div>
                  </Card>
                  <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                    {[0, 1, 2].map((idx) => (
                      <Card key={idx} className="h-56 p-4 animate-pulse space-y-3">
                        <div className="h-4 w-20 rounded bg-nexus-surface" />
                        <div className="h-7 w-24 rounded bg-nexus-surface" />
                        <div className="h-10 w-full rounded bg-nexus-surface" />
                        <div className="h-8 w-full rounded bg-nexus-surface mt-auto" />
                      </Card>
                    ))}
                  </div>
                </div>
              ) : billing ? (
                <>
                  {/* 1. Current Plan & Monthly Quota */}
                  {(() => {
                    const included = Math.max(billing.current_plan.included_ai_tokens || 1, 1)
                    const used = billing.usage.total_tokens || 0
                    const rawPct = (used / included) * 100
                    const clampedPct = Math.min(100, Math.max(0, rawPct))
                    const pctLabel =
                      rawPct > 0 && rawPct < 0.1 ? "<0.1%" : `${Math.round(rawPct * 10) / 10}%`
                    const barColor =
                      rawPct >= 100
                        ? "bg-nexus-danger"
                        : rawPct >= 80
                          ? "bg-amber-500"
                          : "bg-nexus-primary"

                    return (
                      <Card className="overflow-hidden">
                        <div className="p-5 space-y-5">
                          <div className="flex flex-wrap items-start justify-between gap-4">
                            <div>
                              <div className="flex items-center gap-2">
                                <span className="text-base font-semibold text-nexus-text">
                                  {billing.current_plan.name} Plan
                                </span>
                                <NexusBadge variant="primary">Active</NexusBadge>
                              </div>
                              <p className="text-xs text-nexus-muted mt-1">
                                {formatPeriodRange(billing.usage.period_start, billing.usage.period_end)}
                              </p>
                            </div>

                            <div className="flex items-center gap-3">
                              <div className="inline-flex items-center gap-1.5 h-7 px-2.5 rounded-md border border-nexus-border bg-nexus-surface text-xs text-nexus-text tabular-nums">
                                <Users className="w-3.5 h-3.5 text-nexus-muted" />
                                <span>
                                  {billing.seats.used} / {billing.seats.limit} seats
                                </span>
                              </div>
                              <div className="text-right">
                                <span className="text-xl font-semibold text-nexus-text tabular-nums">
                                  {formatPriceDollars(billing.current_plan.amount_cents)}
                                </span>
                                <span className="text-xs text-nexus-muted">
                                  /{billing.current_plan.billing_interval === "yearly" ? "yr" : "mo"}
                                </span>
                              </div>
                            </div>
                          </div>

                          {/* Token quota progress */}
                          <div>
                            <div className="flex items-center justify-between text-xs mb-2">
                              <span className="font-medium text-nexus-text flex items-center gap-1.5">
                                <Sparkles className="w-3.5 h-3.5 text-nexus-accent" />
                                Monthly AI Token Quota
                              </span>
                              <span className="text-nexus-muted tabular-nums">
                                <strong className="font-semibold text-nexus-text">
                                  {formatTokens(used)}
                                </strong>{" "}
                                / {formatTokens(included)} tokens ({pctLabel})
                              </span>
                            </div>
                            <div className="h-2 w-full rounded-full bg-nexus-surface overflow-hidden border border-nexus-border/60">
                              <div
                                className={`h-full rounded-full transition-[width] duration-300 ${barColor}`}
                                style={{ width: `${used > 0 ? Math.max(clampedPct, 1.5) : 0}%` }}
                              />
                            </div>
                            <p className="text-[11px] text-nexus-muted mt-1.5">
                              {formatOverageRate(billing.current_plan.token_overage_rate_cents_per_1k)}
                            </p>
                          </div>
                        </div>

                        {/* Breakdown strip */}
                        <div className="grid grid-cols-3 divide-x divide-nexus-border border-t border-nexus-border bg-nexus-surface/40">
                          <div className="px-4 py-3">
                            <p className="text-[11px] text-nexus-muted">Prompt Tokens</p>
                            <p className="text-sm font-semibold text-nexus-text tabular-nums mt-0.5">
                              {billing.usage.prompt_tokens.toLocaleString()}
                            </p>
                          </div>
                          <div className="px-4 py-3">
                            <p className="text-[11px] text-nexus-muted">Completion Tokens</p>
                            <p className="text-sm font-semibold text-nexus-text tabular-nums mt-0.5">
                              {billing.usage.completion_tokens.toLocaleString()}
                            </p>
                          </div>
                          <div className="px-4 py-3">
                            <p className="text-[11px] text-nexus-muted">AI Requests</p>
                            <p className="text-sm font-semibold text-nexus-text tabular-nums mt-0.5">
                              {billing.usage.requests_count.toLocaleString()}
                            </p>
                          </div>
                        </div>
                      </Card>
                    )
                  })()}

                  {/* 2. Usage by Model */}
                  <Card className="overflow-hidden">
                    <div className="px-4 py-3 border-b border-nexus-border flex items-center justify-between">
                      <div className="flex items-center gap-2">
                        <Cpu className="w-4 h-4 text-nexus-muted" />
                        <h3 className="text-sm font-medium text-nexus-text">Usage by Model</h3>
                      </div>
                      <span className="text-xs text-nexus-muted tabular-nums">
                        {billing.by_model.length}{" "}
                        {billing.by_model.length === 1 ? "model" : "models"} used
                      </span>
                    </div>

                    {billing.by_model.length === 0 ? (
                      <div className="px-4 py-8 text-center">
                        <Cpu className="w-6 h-6 text-nexus-muted/60 mx-auto mb-2" />
                        <p className="text-[13px] font-medium text-nexus-text">
                          No AI usage recorded this cycle
                        </p>
                        <p className="text-xs text-nexus-muted mt-1 max-w-sm mx-auto">
                          Select a model in any channel composer and click Ask AI or mention @ai to see per-model token metrics here.
                        </p>
                      </div>
                    ) : (
                      <div className="divide-y divide-nexus-border">
                        {billing.by_model.map((item) => {
                          const share =
                            billing.usage.total_tokens > 0
                              ? Math.round((item.total_tokens / billing.usage.total_tokens) * 100)
                              : 0
                          return (
                            <div key={item.model} className="px-4 py-3 space-y-1.5">
                              <div className="flex items-center justify-between gap-3">
                                <div className="min-w-0 flex items-center gap-2">
                                  <span className="text-[13px] font-mono font-medium text-nexus-text truncate">
                                    {item.model}
                                  </span>
                                  <NexusBadge variant="outline">
                                    {item.requests_count}{" "}
                                    {item.requests_count === 1 ? "req" : "reqs"}
                                  </NexusBadge>
                                </div>
                                <span className="text-xs font-medium text-nexus-text tabular-nums shrink-0">
                                  {item.total_tokens.toLocaleString()} tokens
                                  <span className="text-nexus-muted font-normal ml-1.5">
                                    ({share}%)
                                  </span>
                                </span>
                              </div>
                              <div className="h-1.5 w-full rounded-full bg-nexus-surface overflow-hidden">
                                <div
                                  className="h-full rounded-full bg-nexus-primary/80"
                                  style={{ width: `${Math.max(share, 2)}%` }}
                                />
                              </div>
                              <div className="flex items-center gap-4 text-[11px] text-nexus-muted tabular-nums">
                                <span>Prompt: {item.prompt_tokens.toLocaleString()}</span>
                                <span>Completion: {item.completion_tokens.toLocaleString()}</span>
                              </div>
                            </div>
                          )
                        })}
                      </div>
                    )}
                  </Card>

                  {/* 3. Available Plans */}
                  <div>
                    <h3 className="text-sm font-semibold text-nexus-text mb-3">Available Plans</h3>
                    <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                      {billing.plans.map((plan) => {
                        const isCurrent = plan.id === billing.current_plan.id
                        const isUpdating = updatingPlanId === plan.id
                        const isUpgrade = plan.amount_cents > billing.current_plan.amount_cents

                        return (
                          <Card
                            key={plan.id}
                            className={`p-4 flex flex-col justify-between transition-colors ${
                              isCurrent
                                ? "border-nexus-primary bg-nexus-primary/[0.04]"
                                : "hover:border-nexus-muted/50"
                            }`}
                          >
                            <div>
                              <div className="flex items-center justify-between gap-2 mb-1">
                                <h4 className="text-sm font-semibold text-nexus-text">
                                  {plan.name}
                                </h4>
                                {isCurrent && <NexusBadge variant="primary">Current</NexusBadge>}
                              </div>

                              <div className="flex items-baseline gap-1 mt-2 mb-2">
                                <span className="text-2xl font-semibold text-nexus-text tabular-nums">
                                  {formatPriceDollars(plan.amount_cents)}
                                </span>
                                <span className="text-xs text-nexus-muted">
                                  /{plan.billing_interval === "yearly" ? "yr" : "mo"}
                                </span>
                              </div>

                              <p className="text-xs text-nexus-muted leading-relaxed min-h-[32px]">
                                {plan.description}
                              </p>

                              <ul className="mt-4 pt-3 border-t border-nexus-border space-y-2 text-xs text-nexus-text">
                                <li className="flex items-center gap-2">
                                  <Check className="w-3.5 h-3.5 text-nexus-accent shrink-0" />
                                  <span className="tabular-nums">
                                    {formatTokens(plan.included_ai_tokens)} AI tokens / month
                                  </span>
                                </li>
                                <li className="flex items-center gap-2">
                                  <Check className="w-3.5 h-3.5 text-nexus-accent shrink-0" />
                                  <span className="tabular-nums">
                                    Up to {plan.seat_limit} workspace seats
                                  </span>
                                </li>
                                <li className="flex items-center gap-2">
                                  <Check className="w-3.5 h-3.5 text-nexus-accent shrink-0" />
                                  <span>{formatOverageRate(plan.token_overage_rate_cents_per_1k)}</span>
                                </li>
                              </ul>
                            </div>

                            <div className="mt-5">
                              <NexusButton
                                variant={isCurrent ? "secondary" : isUpgrade ? "primary" : "secondary"}
                                size="sm"
                                disabled={isCurrent || Boolean(updatingPlanId)}
                                onClick={() => void handlePlanChange(plan.id)}
                                className="w-full"
                              >
                                {isUpdating ? (
                                  <>
                                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                    Updating…
                                  </>
                                ) : isCurrent ? (
                                  "Current Plan"
                                ) : isUpgrade ? (
                                  `Upgrade to ${plan.name}`
                                ) : (
                                  `Switch to ${plan.name}`
                                )}
                              </NexusButton>
                            </div>
                          </Card>
                        )
                      })}
                    </div>
                  </div>
                </>
              ) : null}
            </div>
          )}

          {activeSection === "privacy" && (
            <div>
              <h2 className="text-xl font-semibold text-nexus-text mb-1">Privacy & Security</h2>
              <p className="text-sm text-nexus-muted mb-6">
                Transport security and workspace data isolation details.
              </p>

              <Card className="divide-y divide-nexus-border">
                <div className="flex items-start gap-3 px-4 py-3.5">
                  <Shield className="w-4 h-4 text-nexus-muted mt-0.5 shrink-0" />
                  <div>
                    <h3 className="text-sm font-medium text-nexus-text">
                      End-to-End Encrypted Transport
                    </h3>
                    <p className="text-[13px] text-nexus-muted mt-0.5">
                      All messages and streaming tokens are encrypted in transit via TLS 1.3.
                    </p>
                  </div>
                </div>
                <div className="px-4 py-3.5">
                  <p className="text-[13px] text-nexus-muted leading-relaxed">
                    Nexus Chat uses strict tenant-isolated vector memory and PostgreSQL Row-Level security to ensure your personal workspace data remains strictly private to authorized members.
                  </p>
                </div>
              </Card>
            </div>
          )}

          {activeSection === "notifications" && (
            <div>
              <h2 className="text-xl font-semibold text-nexus-text mb-1">
                Notification Preferences
              </h2>
              <p className="text-sm text-nexus-muted mb-6">
                Choose which workspace events trigger alerts.
              </p>

              <Card className="divide-y divide-nexus-border">
                {[
                  {
                    key: "mentions" as const,
                    label: "Mentions & Replies",
                    desc: "Notify when someone mentions your name or replies to your thread",
                  },
                  {
                    key: "directMessages" as const,
                    label: "Direct Messages",
                    desc: "Instant notifications for 1-on-1 private messages",
                  },
                  {
                    key: "groupInvites" as const,
                    label: "Group Invites",
                    desc: "Alerts when you are invited or added to a new team group",
                  },
                ].map((item) => (
                  <div
                    key={item.key}
                    className="flex items-center justify-between gap-6 px-4 py-3.5"
                  >
                    <div>
                      <span className="text-sm font-medium text-nexus-text">{item.label}</span>
                      <p className="text-[13px] text-nexus-muted mt-0.5">{item.desc}</p>
                    </div>
                    <Switch
                      checked={notifications[item.key]}
                      onChange={(val) =>
                        setNotifications((prev) => ({ ...prev, [item.key]: val }))
                      }
                      label={`Toggle ${item.label}`}
                    />
                  </div>
                ))}
              </Card>
            </div>
          )}

          {activeSection === "appearance" && (
            <div>
              <h2 className="text-xl font-semibold text-nexus-text mb-1">Appearance</h2>
              <p className="text-sm text-nexus-muted mb-6">
                Customize how Nexus Chat looks on your device. Changes apply instantly.
              </p>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 mb-6">
                {[
                  {
                    id: "light" as const,
                    label: "Light",
                    desc: "Crisp daylight interface",
                    swatch: (
                      <div className="w-full h-12 rounded-md border border-[#d4dae4] bg-[#f8fafc] p-2 flex flex-col justify-between mb-3">
                        <div className="h-2 w-12 rounded-sm bg-[#0f172a]/80" />
                        <div className="flex gap-1.5">
                          <div className="h-2 w-8 rounded-sm bg-[#e03c31]" />
                          <div className="h-2 w-14 rounded-sm bg-[#e2e8f0]" />
                        </div>
                      </div>
                    ),
                  },
                  {
                    id: "dark" as const,
                    label: "Dark",
                    desc: "Low-glare obsidian theme",
                    swatch: (
                      <div className="w-full h-12 rounded-md border border-[#2f343d] bg-[#161a1d] p-2 flex flex-col justify-between mb-3">
                        <div className="h-2 w-12 rounded-sm bg-[#ededed]/80" />
                        <div className="flex gap-1.5">
                          <div className="h-2 w-8 rounded-sm bg-[#a4161a]" />
                          <div className="h-2 w-14 rounded-sm bg-[#232830]" />
                        </div>
                      </div>
                    ),
                  },
                  {
                    id: "system" as const,
                    label: "System",
                    desc: "Follows OS preference",
                    swatch: (
                      <div className="w-full h-12 rounded-md border border-nexus-border overflow-hidden flex mb-3">
                        <div className="w-1/2 bg-[#f8fafc] p-2 flex flex-col justify-between">
                          <div className="h-2 w-6 rounded-sm bg-[#0f172a]/80" />
                          <div className="h-2 w-5 rounded-sm bg-[#e03c31]" />
                        </div>
                        <div className="w-1/2 bg-[#161a1d] p-2 flex flex-col justify-between">
                          <div className="h-2 w-6 rounded-sm bg-[#ededed]/80" />
                          <div className="h-2 w-5 rounded-sm bg-[#a4161a]" />
                        </div>
                      </div>
                    ),
                  },
                ].map((t) => {
                  const isActive = theme === t.id
                  return (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => setTheme(t.id)}
                      className={`flex flex-col text-left p-3 rounded-lg border transition-colors ${
                        isActive
                          ? "border-nexus-primary bg-nexus-primary/5"
                          : "border-nexus-border bg-nexus-card hover:bg-nexus-hover"
                      }`}
                    >
                      {t.swatch}
                      <div className="flex items-center justify-between w-full">
                        <span className="text-[13px] font-medium text-nexus-text">{t.label}</span>
                        {isActive && <Check className="w-3.5 h-3.5 text-nexus-accent" />}
                      </div>
                      <span className="text-xs text-nexus-muted mt-0.5">{t.desc}</span>
                    </button>
                  )
                })}
              </div>

              <Card className="px-4 py-3 text-[13px] text-nexus-muted flex items-center gap-2.5">
                <Palette className="w-4 h-4 text-nexus-muted shrink-0" />
                <span>
                  Theme preference is saved to your browser and synchronized across all pages.
                </span>
              </Card>
            </div>
          )}

          {/* Delete Account Confirmation Modal */}
          <Modal
            isOpen={showDeleteModal}
            onClose={() => setShowDeleteModal(false)}
            title="Delete Account"
            size="sm"
            footer={
              <>
                <NexusButton variant="secondary" onClick={() => setShowDeleteModal(false)}>
                  Cancel
                </NexusButton>
                <NexusButton
                  variant="danger"
                  onClick={async () => {
                    try {
                      await deleteAccount()
                    } catch (err) {
                      console.error("Failed to delete account from backend", err)
                    } finally {
                      setShowDeleteModal(false)
                      logout()
                      navigate("/login")
                    }
                  }}
                >
                  Yes, Delete My Account
                </NexusButton>
              </>
            }
          >
            <p className="text-sm text-nexus-muted leading-relaxed">
              Are you sure you want to delete your account? This action cannot be undone and will permanently remove all your data.
            </p>
          </Modal>
        </div>
      </main>
    </div>
  )
}
