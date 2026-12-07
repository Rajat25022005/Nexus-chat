import { useState, useEffect, useRef } from "react"
import { useNavigate, Link } from "react-router-dom"
import { useAuthStore } from "../stores/authStore"
import { authService } from "../services/auth/authService"
import { sendVerificationOtp, verifyEmailOtp, extractApiError } from "../api/auth"
import { Mail, Lock, Eye, EyeOff, ArrowRight, Check, KeyRound, CheckCircle2 } from "lucide-react"
import NexusButton from "../components/ui/NexusButton"
import NexusInput from "../components/ui/NexusInput"
import NexusLogo from "../components/ui/NexusLogo"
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
  const [pendingAuth, setPendingAuth] = useState<{
    token: string
    email: string
    displayName: string
  } | null>(null)
  const [otpCode, setOtpCode] = useState("")
  const [otpInfo, setOtpInfo] = useState("")
  const [otpLoading, setOtpLoading] = useState(false)
  const [resending, setResending] = useState(false)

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
      setPendingAuth({
        token: access_token,
        email: user.email,
        displayName: user.display_name,
      })
      try {
        const otpRes = await sendVerificationOtp(user.email)
        setOtpInfo(otpRes.message || "We sent a 6-digit verification code to your email.")
      } catch {
        setOtpInfo("Account created! You can verify your email now or later from Profile.")
      }
      setLoading(false)
    } catch (err: unknown) {
      console.error(err)
      setError(extractApiError(err, "Signup failed"))
      setLoading(false)
    }
  }

  const finishSignup = () => {
    if (!pendingAuth) return
    useAuthStore.getState().login(pendingAuth.token, pendingAuth.email, pendingAuth.displayName)
    navigate("/onboarding", { replace: true })
  }

  const handleVerifyOtp = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!pendingAuth) return
    setError("")
    const cleanCode = otpCode.replace(/\D/g, "")
    if (cleanCode.length !== 6) {
      setError("Please enter the 6-digit verification code.")
      return
    }
    setOtpLoading(true)
    try {
      await verifyEmailOtp(pendingAuth.email, cleanCode)
      finishSignup()
    } catch (err: unknown) {
      setError(extractApiError(err, "Invalid or expired verification code."))
      setOtpLoading(false)
    }
  }

  const handleResendOtp = async () => {
    if (!pendingAuth) return
    setError("")
    setResending(true)
    try {
      const otpRes = await sendVerificationOtp(pendingAuth.email)
      setOtpInfo(otpRes.message || "A fresh 6-digit code has been sent.")
    } catch (err: unknown) {
      setError(extractApiError(err, "Could not resend verification code."))
    } finally {
      setResending(false)
    }
  }

  return (
    <div className="min-h-screen bg-nexus-bg text-nexus-text flex flex-col">
      {/* Brand header */}
      <header className="h-14 px-6 flex items-center shrink-0">
        <Link to="/" className="inline-flex items-center">
          <NexusLogo size="sm" showWordmark />
        </Link>
      </header>

      {/* Main centered column */}
      <main id="main-content" className="flex-1 flex items-center justify-center p-4 pb-12">
        <div ref={cardRef} className="w-full max-w-[380px]">
          {pendingAuth ? (
            <>
              <div className="mb-6">
                <h1 className="text-[22px] font-semibold tracking-tight text-nexus-text leading-tight">
                  Verify your email
                </h1>
                <p className="text-sm text-nexus-muted mt-1">
                  Enter the 6-digit code sent to <span className="text-nexus-text font-medium">{pendingAuth.email}</span>
                </p>
              </div>

              <Card className="p-6">
                <form onSubmit={handleVerifyOtp} className="space-y-4">
                  {otpInfo && (
                    <div
                      role="status"
                      className="text-[13px] text-nexus-success bg-nexus-success/10 border border-nexus-success/30 rounded-lg px-3 py-2 flex items-start gap-2"
                    >
                      <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
                      <span>{otpInfo}</span>
                    </div>
                  )}

                  {error && (
                    <div
                      role="alert"
                      className="text-[13px] text-nexus-danger bg-nexus-danger/5 border border-nexus-danger/30 rounded-lg px-3 py-2"
                    >
                      {error}
                    </div>
                  )}

                  <NexusInput
                    label="6-digit verification code"
                    type="text"
                    inputMode="numeric"
                    maxLength={6}
                    value={otpCode}
                    onChange={(e) => setOtpCode(e.target.value.replace(/\D/g, "").slice(0, 6))}
                    placeholder="123456"
                    icon={<KeyRound className="w-4 h-4" />}
                    className="font-mono tracking-[0.25em]"
                    autoFocus
                  />

                  <NexusButton
                    type="submit"
                    fullWidth
                    size="md"
                    loading={otpLoading}
                    disabled={otpLoading || otpCode.length !== 6}
                  >
                    Verify & Continue <ArrowRight className="w-4 h-4" />
                  </NexusButton>

                  <div className="flex items-center justify-between pt-1 text-xs">
                    <button
                      type="button"
                      disabled={resending}
                      onClick={handleResendOtp}
                      className="text-nexus-accent hover:underline font-medium disabled:opacity-50"
                    >
                      {resending ? "Sending..." : "Resend code"}
                    </button>
                    <button
                      type="button"
                      onClick={finishSignup}
                      className="text-nexus-muted hover:text-nexus-text transition-colors"
                    >
                      Skip for now →
                    </button>
                  </div>
                </form>
              </Card>
            </>
          ) : (
            <>
              <div className="mb-6">
                <h1 className="text-[22px] font-semibold tracking-tight text-nexus-text leading-tight">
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
            </>
          )}
        </div>
      </main>
    </div>
  )
}
