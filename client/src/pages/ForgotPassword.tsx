import { useState, useEffect } from "react"
import { Link, useNavigate } from "react-router-dom"
import { Mail, Lock, KeyRound, ArrowLeft, ArrowRight, Eye, EyeOff, CheckCircle2 } from "lucide-react"
import { requestPasswordReset, resetPasswordWithOtp, extractApiError } from "../api/auth"
import Card from "../components/ui/Card"
import NexusButton from "../components/ui/NexusButton"
import NexusInput from "../components/ui/NexusInput"
import NexusLogo from "../components/ui/NexusLogo"
import IconButton from "../components/ui/IconButton"

export default function ForgotPassword() {
  const navigate = useNavigate()

  const [step, setStep] = useState<"email" | "reset">("email")
  const [email, setEmail] = useState("")
  const [code, setCode] = useState("")
  const [newPassword, setNewPassword] = useState("")
  const [confirmPassword, setConfirmPassword] = useState("")
  const [showPassword, setShowPassword] = useState(false)
  const [loading, setLoading] = useState(false)
  const [resending, setResending] = useState(false)
  const [error, setError] = useState("")
  const [info, setInfo] = useState("")

  useEffect(() => {
    document.title = "Reset Password — Nexus Chat"
  }, [])

  const handleRequestCode = async (e?: React.FormEvent) => {
    e?.preventDefault()
    setError("")
    setInfo("")

    const cleanEmail = email.trim()
    if (!cleanEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      setError("Please enter a valid email address.")
      return
    }

    setLoading(true)
    try {
      const res = await requestPasswordReset(cleanEmail)
      setInfo(res.message || "A 6-digit reset code has been sent to your email.")
      setStep("reset")
    } catch (err: unknown) {
      setError(extractApiError(err, "Could not send reset code. Please try again."))
    } finally {
      setLoading(false)
    }
  }

  const handleResend = async () => {
    setError("")
    setInfo("")
    setResending(true)
    try {
      const res = await requestPasswordReset(email.trim())
      setInfo(res.message || "A fresh 6-digit reset code has been sent.")
    } catch (err: unknown) {
      setError(extractApiError(err, "Could not resend code."))
    } finally {
      setResending(false)
    }
  }

  const handleResetPassword = async (e: React.FormEvent) => {
    e.preventDefault()
    setError("")

    const cleanCode = code.replace(/\D/g, "")
    if (cleanCode.length !== 6) {
      setError("Please enter the 6-digit verification code.")
      return
    }
    if (newPassword.length < 8) {
      setError("New password must be at least 8 characters long.")
      return
    }
    if (newPassword !== confirmPassword) {
      setError("Passwords do not match.")
      return
    }

    setLoading(true)
    try {
      await resetPasswordWithOtp(email.trim(), cleanCode, newPassword)
      navigate("/login", {
        replace: true,
        state: { resetSuccess: "Password reset successfully. Sign in with your new password." },
      })
    } catch (err: unknown) {
      setError(extractApiError(err, "Failed to reset password. Check your code and try again."))
    } finally {
      setLoading(false)
    }
  }

  return (
    <div className="min-h-screen bg-nexus-bg text-nexus-text flex flex-col">
      <header className="h-14 px-6 flex items-center shrink-0">
        <Link to="/" className="inline-flex items-center">
          <NexusLogo size="sm" showWordmark />
        </Link>
      </header>

      <main id="main-content" className="flex-1 flex items-center justify-center p-4 pb-12">
        <div className="w-full max-w-[400px]">
          <div className="mb-6">
            <h1 className="text-[22px] font-semibold tracking-tight text-nexus-text leading-tight">
              {step === "email" ? "Reset your password" : "Enter verification code"}
            </h1>
            <p className="text-sm text-nexus-muted mt-1">
              {step === "email"
                ? "We'll send a 6-digit OTP code to your email address."
                : `Enter the 6-digit code sent to ${email} and choose a new password.`}
            </p>
          </div>

          <Card className="p-6">
            {step === "email" ? (
              <form onSubmit={handleRequestCode} className="space-y-4">
                {error && (
                  <div
                    role="alert"
                    className="text-[13px] text-nexus-danger bg-nexus-danger/5 border border-nexus-danger/30 rounded-lg px-3 py-2"
                  >
                    {error}
                  </div>
                )}

                <NexusInput
                  label="Email address"
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="you@company.com"
                  icon={<Mail className="w-4 h-4" />}
                  autoFocus
                />

                <NexusButton type="submit" fullWidth size="md" loading={loading} disabled={loading || !email.trim()}>
                  Send 6-digit code <ArrowRight className="w-4 h-4" />
                </NexusButton>
              </form>
            ) : (
              <form onSubmit={handleResetPassword} className="space-y-4">
                {info && (
                  <div
                    role="status"
                    className="text-[13px] text-nexus-success bg-nexus-success/10 border border-nexus-success/30 rounded-lg px-3 py-2 flex items-start gap-2"
                  >
                    <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
                    <span>{info}</span>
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
                  label="6-digit OTP code"
                  type="text"
                  inputMode="numeric"
                  maxLength={6}
                  value={code}
                  onChange={(e) => setCode(e.target.value.replace(/\D/g, "").slice(0, 6))}
                  placeholder="123456"
                  icon={<KeyRound className="w-4 h-4" />}
                  className="font-mono tracking-[0.25em]"
                  autoFocus
                />

                <NexusInput
                  label="New password"
                  type={showPassword ? "text" : "password"}
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  placeholder="At least 8 characters"
                  icon={<Lock className="w-4 h-4" />}
                  rightElement={
                    <IconButton
                      label={showPassword ? "Hide password" : "Show password"}
                      size="sm"
                      onClick={() => setShowPassword((prev) => !prev)}
                      className="h-6 w-6"
                    >
                      {showPassword ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                    </IconButton>
                  }
                />

                <NexusInput
                  label="Confirm new password"
                  type={showPassword ? "text" : "password"}
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  placeholder="Repeat new password"
                  icon={<Lock className="w-4 h-4" />}
                />

                <NexusButton
                  type="submit"
                  fullWidth
                  size="md"
                  loading={loading}
                  disabled={loading || code.length !== 6 || !newPassword || !confirmPassword}
                >
                  Reset Password <ArrowRight className="w-4 h-4" />
                </NexusButton>

                <div className="flex items-center justify-between pt-1 text-xs">
                  <button
                    type="button"
                    onClick={() => {
                      setStep("email")
                      setError("")
                    }}
                    className="text-nexus-muted hover:text-nexus-text transition-colors"
                  >
                    Change email
                  </button>
                  <button
                    type="button"
                    disabled={resending}
                    onClick={handleResend}
                    className="text-nexus-accent hover:underline font-medium disabled:opacity-50"
                  >
                    {resending ? "Sending..." : "Resend code"}
                  </button>
                </div>
              </form>
            )}
          </Card>

          <p className="mt-5 text-center text-[13px] text-nexus-muted">
            <Link
              to="/login"
              className="inline-flex items-center gap-1.5 text-nexus-muted hover:text-nexus-text transition-colors font-medium"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              Back to sign in
            </Link>
          </p>
        </div>
      </main>
    </div>
  )
}
