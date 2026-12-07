import { useState, useEffect, useRef } from "react"
import { useNavigate, Link, useLocation } from "react-router-dom"
import { useAuthStore } from "../stores/authStore"
import { authService } from "../services/auth/authService"
import { Eye, EyeOff, Mail, Lock, ArrowRight } from "lucide-react"
import NexusButton from "../components/ui/NexusButton"
import NexusInput from "../components/ui/NexusInput"
import NexusLogo from "../components/ui/NexusLogo"
import IconButton from "../components/ui/IconButton"
import Card from "../components/ui/Card"
import gsap from "gsap"

export default function Login() {
  const [email, setEmail] = useState("")
  const [password, setPassword] = useState("")
  const [showPassword, setShowPassword] = useState(false)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState("")

  const { token } = useAuthStore()
  const navigate = useNavigate()
  const location = useLocation()
  const resetSuccess = (location.state as { resetSuccess?: string } | null)?.resetSuccess || ""
  const cardRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (token) {
      navigate("/chat", { replace: true })
    }
  }, [token, navigate])

  useEffect(() => {
    document.title = "Login — Nexus Chat"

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

  const handleLogin = async () => {
    if (!email.trim() || !password) return
    setError("")
    setLoading(true)

    try {
      const { user, token: access_token } = await authService.login(email, password)
      useAuthStore.getState().login(access_token, user.email, user.display_name)
      navigate("/chat", { replace: true })
    } catch (err: unknown) {
      console.error(err)
      const message =
        typeof err === "object" && err !== null && "response" in err
          ? (err as { response?: { data?: { error?: string } } }).response?.data?.error
          : err instanceof Error
          ? err.message
          : "Login failed"
      setError(message || "Login failed")
      setLoading(false)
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
          <div className="mb-6">
            <h1 className="text-[22px] font-semibold text-nexus-text leading-tight">
              Sign in to Nexus
            </h1>
            <p className="text-sm text-nexus-muted mt-1">
              Sign in to your workspace
            </p>
          </div>

          <Card className="p-6 space-y-4">
            {resetSuccess && (
              <div
                role="status"
                className="text-[13px] text-nexus-success bg-nexus-success/10 border border-nexus-success/30 rounded-lg px-3 py-2"
              >
                {resetSuccess}
              </div>
            )}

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
              onKeyDown={(e) => e.key === "Enter" && handleLogin()}
              placeholder="you@company.com"
              icon={<Mail className="w-4 h-4" />}
            />

            <div className="space-y-1.5">
              <NexusInput
                label="Password"
                type={showPassword ? "text" : "password"}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                onKeyDown={(e) => e.key === "Enter" && handleLogin()}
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
              <div className="flex justify-end">
                <Link
                  to="/forgot-password"
                  className="text-xs text-nexus-muted hover:text-nexus-accent transition-colors"
                >
                  Forgot password?
                </Link>
              </div>
            </div>

            <NexusButton
              fullWidth
              size="md"
              onClick={handleLogin}
              disabled={loading || !email || !password}
              loading={loading}
            >
              Sign In <ArrowRight className="w-4 h-4" />
            </NexusButton>
          </Card>

          <p className="mt-5 text-center text-[13px] text-nexus-muted">
            Don't have an account?{" "}
            <Link to="/signup" className="text-nexus-accent hover:underline font-medium">
              Sign up
            </Link>
          </p>
        </div>
      </main>
    </div>
  )
}
