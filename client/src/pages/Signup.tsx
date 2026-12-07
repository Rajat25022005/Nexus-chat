import { useState, useEffect, useRef } from "react"
import { useNavigate, Link } from "react-router-dom"
import { useAuthStore } from "../stores/authStore"
import { authService } from "../services/auth/authService"
import { Mail, Lock, Eye, EyeOff, ArrowRight, Check } from "lucide-react"
import NexusButton from "../components/ui/NexusButton"
import NexusInput from "../components/ui/NexusInput"
import IconButton from "../components/ui/IconButton"
import Card from "../components/ui/Card"
import gsap from "gsap"

function isValidEmail(email: string) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)
}

function getPasswordStrength(password: string): number {
  let score = 0
  if (password.length >= 8) score++
  if (/[a-z]/.test(password) && /[A-Z]/.test(password)) score++
  if (/\d/.test(password)) score++
  if (/[^a-zA-Z0-9]/.test(password)) score++
  return score
}

const strengthLabels = ["Weak", "Fair", "Good", "Strong"]
const strengthColors = ["bg-nexus-danger", "bg-nexus-warning", "bg-nexus-warning", "bg-nexus-success"]

export default function Signup() {
  const [email, setEmail] = useState("")
  const [password, setPassword] = useState("")
  const [confirmPassword, setConfirmPassword] = useState("")
  const [showPassword, setShowPassword] = useState(false)
  const [showConfirmPassword, setShowConfirmPassword] = useState(false)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState("")
  const [agreed, setAgreed] = useState(false)

  const { token } = useAuthStore()
  const navigate = useNavigate()
  const cardRef = useRef<HTMLDivElement>(null)

  const strength = getPasswordStrength(password)

  useEffect(() => {
    if (token) {
      navigate("/onboarding", { replace: true })
    }
  }, [token, navigate])

  useEffect(() => {
    document.title = "Sign Up — Nexus Chat"

    const prefersReduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches
    if (prefersReduced || !cardRef.current) return

    const ctx = gsap.context(() => {
      gsap.fromTo(
        cardRef.current,
        { opacity: 0 },
        { opacity: 1, duration: 0.2, ease: "power2.out" }
      )
    }, cardRef)

    return () => ctx.revert()
  }, [])

  const handleSignup = async () => {
    setError("")

    if (!isValidEmail(email)) {
      setError("Please enter a valid email")
      return
    }
    if (password.length < 6) {
      setError("Password must be at least 6 characters")
      return
    }
    if (password !== confirmPassword) {
      setError("Passwords do not match")
      return
    }
    if (!agreed) {
      setError("Please agree to the terms")
      return
    }

    setLoading(true)

    try {
      const { user, token: access_token } = await authService.register(email, password, email.split("@")[0])
      useAuthStore.getState().login(access_token, user.email, user.display_name)
      navigate("/onboarding", { replace: true })
    } catch (err: unknown) {
      console.error(err)
      const message =
        typeof err === "object" && err !== null && "response" in err
          ? (err as { response?: { data?: { error?: string } } }).response?.data?.error
          : err instanceof Error
          ? err.message
          : "Signup failed"
      setError(message || "Signup failed")
      setLoading(false)
    }
  }

  return (
    <div className="min-h-screen bg-nexus-bg text-nexus-text flex flex-col">
      {/* Brand header */}
      <header className="h-14 px-6 flex items-center shrink-0">
        <Link to="/" className="inline-flex items-center gap-2.5">
          <div className="w-6 h-6 rounded-md bg-nexus-primary flex items-center justify-center">
            <img src="/nexus.svg" alt="Nexus" className="w-4 h-4" />
          </div>
          <span className="text-[15px] font-semibold text-nexus-text">Nexus</span>
        </Link>
      </header>

      {/* Main centered column */}
      <main id="main-content" className="flex-1 flex items-center justify-center p-4 pb-12">
        <div ref={cardRef} className="w-full max-w-[380px]">
          <div className="mb-6">
            <h1 className="text-[22px] font-semibold text-nexus-text leading-tight">
              Create your account
            </h1>
            <p className="text-sm text-nexus-muted mt-1">
              Start your team's Nexus workspace
            </p>
          </div>

          <Card className="p-6 space-y-4">
            {error && (
              <div
                role="alert"
                className="text-[13px] text-nexus-danger bg-nexus-danger/5 border border-nexus-danger/30 rounded-md px-3 py-2"
              >
                {error}
              </div>
            )}

            <NexusInput
              label="Email"
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="you@company.com"
              icon={<Mail className="w-4 h-4" />}
            />

            <div>
              <NexusInput
                label="Password"
                type={showPassword ? "text" : "password"}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="••••••••"
                icon={<Lock className="w-4 h-4" />}
                rightElement={
                  <IconButton
                    label={showPassword ? "Hide password" : "Show password"}
                    size="sm"
                    onClick={() => setShowPassword(!showPassword)}
                    className="h-6 w-6"
                  >
                    {showPassword ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                  </IconButton>
                }
              />
              {password.length > 0 && (
                <div
                  className="mt-2 space-y-1"
                  role="status"
                  aria-label={`Password strength: ${strengthLabels[strength - 1] || "Too short"}`}
                >
                  <div className="flex gap-1" aria-hidden="true">
                    {[1, 2, 3, 4].map((i) => (
                      <div
                        key={i}
                        className={`h-1 flex-1 rounded-full transition-colors ${
                          i <= strength ? strengthColors[strength - 1] : "bg-nexus-border"
                        }`}
                      />
                    ))}
                  </div>
                  <p
                    className={`text-xs font-medium ${
                      strength <= 1
                        ? "text-nexus-danger"
                        : strength <= 3
                        ? "text-nexus-warning"
                        : "text-nexus-success"
                    }`}
                  >
                    {strengthLabels[strength - 1] || "Too short"}
                  </p>
                </div>
              )}
            </div>

            <NexusInput
              label="Confirm password"
              type={showConfirmPassword ? "text" : "password"}
              value={confirmPassword}
              onChange={(e) => setConfirmPassword(e.target.value)}
              placeholder="••••••••"
              icon={<Lock className="w-4 h-4" />}
              rightElement={
                <IconButton
                  label={showConfirmPassword ? "Hide confirm password" : "Show confirm password"}
                  size="sm"
                  onClick={() => setShowConfirmPassword(!showConfirmPassword)}
                  className="h-6 w-6"
                >
                  {showConfirmPassword ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                </IconButton>
              }
            />

            <div className="flex items-start gap-2.5 pt-0.5">
              <button
                type="button"
                role="checkbox"
                aria-checked={agreed}
                aria-label="I agree to Terms of Service and Privacy Policy"
                onClick={() => setAgreed(!agreed)}
                className={`mt-0.5 w-4 h-4 rounded border flex items-center justify-center shrink-0 transition-colors ${
                  agreed
                    ? "bg-nexus-primary border-nexus-primary"
                    : "border-nexus-border hover:border-nexus-muted"
                }`}
              >
                {agreed && <Check className="w-3 h-3 text-white" />}
              </button>
              <p className="text-xs text-nexus-muted leading-relaxed">
                I agree to the{" "}
                <span className="text-nexus-accent hover:underline cursor-pointer">Terms of Service</span>{" "}
                and{" "}
                <span className="text-nexus-accent hover:underline cursor-pointer">Privacy Policy</span>
              </p>
            </div>

            <NexusButton
              fullWidth
              size="md"
              onClick={handleSignup}
              disabled={loading || !email || !password || !confirmPassword || !agreed}
              loading={loading}
            >
              Create Account <ArrowRight className="w-4 h-4" />
            </NexusButton>
          </Card>

          <p className="mt-5 text-center text-[13px] text-nexus-muted">
            Already have an account?{" "}
            <Link to="/login" className="text-nexus-accent hover:underline font-medium">
              Log in
            </Link>
          </p>
        </div>
      </main>
    </div>
  )
}
