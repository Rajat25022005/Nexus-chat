import { useState, useEffect, useRef } from "react"
import { useNavigate, Link } from "react-router-dom"
import { useAuthStore } from "../stores/authStore"
import { updateProfile } from "../api/auth"
import { ArrowRight, Check, CheckCircle2 } from "lucide-react"
import NexusButton from "../components/ui/NexusButton"
import NexusInput from "../components/ui/NexusInput"
import NexusAvatar from "../components/ui/NexusAvatar"
import Card from "../components/ui/Card"
import gsap from "gsap"

const steps = [
  { id: "profile", label: "Profile" },
  { id: "workspace", label: "Workspace" },
  { id: "done", label: "Complete" },
]

const teamSizes = [
  { label: "Just me", value: "1" },
  { label: "2–10", value: "2-10" },
  { label: "11–50", value: "11-50" },
  { label: "50+", value: "50+" },
]

const useCases = ["Engineering", "Design", "Product", "Marketing", "Support", "Other"]

export default function Onboarding() {
  const { token } = useAuthStore()
  const navigate = useNavigate()

  const [step, setStep] = useState(0)
  const [username, setUsername] = useState("")
  const [fullName, setFullName] = useState("")
  const [bio, setBio] = useState("")
  const [workspaceName, setWorkspaceName] = useState("")
  const [teamSize, setTeamSize] = useState("")
  const [selectedUseCases, setSelectedUseCases] = useState<string[]>([])
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState("")

  const contentRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    document.title = "Welcome — Nexus Chat"
  }, [])

  useEffect(() => {
    const prefersReduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches
    if (prefersReduced || !contentRef.current) return

    const ctx = gsap.context(() => {
      gsap.fromTo(
        contentRef.current,
        { opacity: 0 },
        { opacity: 1, duration: 0.15, ease: "power2.out" }
      )
    })

    return () => ctx.revert()
  }, [step])

  useEffect(() => {
    if (step === 2) {
      const timer = setTimeout(() => navigate("/chat"), 2500)
      return () => clearTimeout(timer)
    }
  }, [step, navigate])

  const handleContinue = async () => {
    if (step === 0) {
      if (!username.trim() || !fullName.trim()) {
        setError("Please fill in all required fields")
        return
      }
      setError("")
      setStep(1)
    } else if (step === 1) {
      setLoading(true)
      setError("")
      try {
        if (!token) throw new Error("Not authenticated")
        await updateProfile(username, undefined, fullName, bio)
        setStep(2)
      } catch (err: unknown) {
        setError(err instanceof Error ? err.message : "Failed to save profile")
      } finally {
        setLoading(false)
      }
    }
  }

  const toggleUseCase = (uc: string) => {
    setSelectedUseCases((prev) =>
      prev.includes(uc) ? prev.filter((c) => c !== uc) : [...prev, uc]
    )
  }

  return (
    <div className="min-h-screen bg-nexus-bg text-nexus-text flex flex-col">
      {/* Brand header */}
      <header className="h-14 px-6 flex items-center shrink-0">
        <Link to="/chat" className="inline-flex items-center gap-2.5">
          <div className="w-6 h-6 rounded-md bg-nexus-primary flex items-center justify-center">
            <img src="/nexus.svg" alt="Nexus" className="w-4 h-4" />
          </div>
          <span className="text-[15px] font-semibold text-nexus-text">Nexus</span>
        </Link>
      </header>

      <main id="main-content" className="flex-1 flex flex-col items-center justify-center p-4 pb-12">
        {/* Progress bar */}
        <div className="w-full max-w-lg mb-5">
          <div className="flex items-center justify-between mb-2">
            <span className="text-xs font-medium text-nexus-muted tabular-nums">
              Step {step + 1} of 3
            </span>
            <span className="text-xs text-nexus-muted">{steps[step].label}</span>
          </div>
          <div className="h-1 w-full rounded-full bg-nexus-surface overflow-hidden">
            <div
              className="h-full rounded-full bg-nexus-primary transition-[width] duration-150"
              style={{ width: `${((step + 1) / steps.length) * 100}%` }}
            />
          </div>
        </div>

        {/* Content */}
        <div ref={contentRef} className="w-full max-w-lg">
          <Card className="p-6">
            {step === 0 && (
              <>
                <h2 className="text-xl font-semibold text-nexus-text mb-1">
                  Set up your profile
                </h2>
                <p className="text-sm text-nexus-muted mb-5">
                  Tell us a bit about yourself.
                </p>

                <div className="flex items-center gap-4 mb-5 pb-5 border-b border-nexus-border">
                  <NexusAvatar name={fullName || username || "?"} size="lg" />
                  <div>
                    <p className="text-sm font-medium text-nexus-text">
                      {fullName || username || "Your avatar"}
                    </p>
                    <p className="text-xs text-nexus-muted">
                      You can upload a custom photo anytime in Profile settings.
                    </p>
                  </div>
                </div>

                {error && (
                  <div
                    role="alert"
                    className="mb-4 text-[13px] text-nexus-danger bg-nexus-danger/5 border border-nexus-danger/30 rounded-md px-3 py-2"
                  >
                    {error}
                  </div>
                )}

                <div className="space-y-4">
                  <NexusInput
                    label="Username *"
                    value={username}
                    onChange={(e) => setUsername(e.target.value)}
                    placeholder="your_username"
                  />
                  <NexusInput
                    label="Full name *"
                    value={fullName}
                    onChange={(e) => setFullName(e.target.value)}
                    placeholder="John Doe"
                  />
                  <div>
                    <label
                      htmlFor="onboarding-bio"
                      className="block text-[13px] font-medium text-nexus-text mb-1.5"
                    >
                      Bio <span className="text-nexus-muted font-normal">(optional)</span>
                    </label>
                    <textarea
                      id="onboarding-bio"
                      value={bio}
                      onChange={(e) => setBio(e.target.value)}
                      maxLength={160}
                      placeholder="Tell us about yourself..."
                      className="w-full rounded-md bg-nexus-input border border-nexus-border px-3 py-2 text-nexus-text text-sm placeholder:text-nexus-muted/70 focus:outline-none focus:border-nexus-primary/60 focus:ring-2 focus:ring-nexus-primary/15 transition-colors resize-none h-20"
                    />
                    <p className="text-xs text-nexus-muted mt-1 text-right tabular-nums">
                      {bio.length}/160
                    </p>
                  </div>
                </div>

                <div className="mt-6 flex justify-end">
                  <NexusButton onClick={handleContinue}>
                    Continue <ArrowRight className="w-4 h-4" />
                  </NexusButton>
                </div>
              </>
            )}

            {step === 1 && (
              <>
                <h2 className="text-xl font-semibold text-nexus-text mb-1">
                  Your workspace
                </h2>
                <p className="text-sm text-nexus-muted mb-5">
                  Customize your team's space.
                </p>

                {error && (
                  <div
                    role="alert"
                    className="mb-4 text-[13px] text-nexus-danger bg-nexus-danger/5 border border-nexus-danger/30 rounded-md px-3 py-2"
                  >
                    {error}
                  </div>
                )}

                <div className="space-y-5">
                  <NexusInput
                    label="Workspace name"
                    value={workspaceName}
                    onChange={(e) => setWorkspaceName(e.target.value)}
                    placeholder="Acme Inc."
                  />

                  {/* Team Size */}
                  <div>
                    <label className="block text-[13px] font-medium text-nexus-text mb-2">
                      Team size
                    </label>
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                      {teamSizes.map((ts) => {
                        const selected = teamSize === ts.value
                        return (
                          <button
                            key={ts.value}
                            type="button"
                            onClick={() => setTeamSize(ts.value)}
                            className={`rounded-lg border p-3 text-[13px] font-medium flex items-center justify-between transition-colors ${
                              selected
                                ? "border-nexus-primary bg-nexus-primary/5 text-nexus-text"
                                : "border-nexus-border bg-nexus-card text-nexus-muted hover:bg-nexus-hover hover:text-nexus-text"
                            }`}
                          >
                            <span>{ts.label}</span>
                            {selected && <Check className="w-3.5 h-3.5 text-nexus-accent shrink-0" />}
                          </button>
                        )
                      })}
                    </div>
                  </div>

                  {/* Use Cases */}
                  <div>
                    <label className="block text-[13px] font-medium text-nexus-text mb-2">
                      What do you use Nexus for?
                    </label>
                    <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                      {useCases.map((uc) => {
                        const selected = selectedUseCases.includes(uc)
                        return (
                          <button
                            key={uc}
                            type="button"
                            onClick={() => toggleUseCase(uc)}
                            className={`rounded-lg border p-3 text-[13px] font-medium flex items-center justify-between transition-colors ${
                              selected
                                ? "border-nexus-primary bg-nexus-primary/5 text-nexus-text"
                                : "border-nexus-border bg-nexus-card text-nexus-muted hover:bg-nexus-hover hover:text-nexus-text"
                            }`}
                          >
                            <span>{uc}</span>
                            {selected && <Check className="w-3.5 h-3.5 text-nexus-accent shrink-0" />}
                          </button>
                        )
                      })}
                    </div>
                  </div>
                </div>

                <div className="mt-6 flex justify-between items-center">
                  <NexusButton variant="ghost" onClick={() => setStep(0)}>
                    Back
                  </NexusButton>
                  <NexusButton onClick={handleContinue} loading={loading}>
                    {loading ? "Saving..." : "Complete Setup"} <ArrowRight className="w-4 h-4" />
                  </NexusButton>
                </div>
              </>
            )}

            {step === 2 && (
              <div className="text-center py-6">
                <CheckCircle2 className="w-10 h-10 text-nexus-success mx-auto mb-3" />
                <h2 className="text-xl font-semibold text-nexus-text mb-1.5">
                  You're all set
                </h2>
                <p className="text-sm text-nexus-muted mb-5">
                  Redirecting you to your workspace...
                </p>
                <NexusButton onClick={() => navigate("/chat")}>
                  Go to workspace <ArrowRight className="w-4 h-4" />
                </NexusButton>
              </div>
            )}
          </Card>
        </div>
      </main>
    </div>
  )
}
