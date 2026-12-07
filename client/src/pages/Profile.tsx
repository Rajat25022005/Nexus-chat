import { useState, useEffect } from "react"
import { useNavigate } from "react-router-dom"
import { useAuthStore } from "../stores/authStore"
import { useWorkspace } from "../context/WorkspaceContext"
import {
  updateProfile,
  getProfile,
  uploadAvatar,
  sendVerificationOtp,
  verifyEmailOtp,
  extractApiError,
} from "../api/auth"
import { uploadFile } from "../api/files"
import { getImageUrl } from "../api/config"
import { validateAvatarFile } from "../lib/fileSecurity"
import {
  ArrowLeft,
  Camera,
  Check,
  Loader2,
  ShieldCheck,
  ShieldAlert,
  KeyRound,
  Mail,
} from "lucide-react"
import NexusButton from "../components/ui/NexusButton"
import NexusInput from "../components/ui/NexusInput"
import NexusAvatar from "../components/ui/NexusAvatar"
import NexusLogo from "../components/ui/NexusLogo"
import IconButton from "../components/ui/IconButton"
import Card from "../components/ui/Card"

export default function Profile() {
  const { token, login } = useAuthStore()
  const { userEmail, username: currentUsername } = useWorkspace()
  const navigate = useNavigate()

  const [username, setUsername] = useState(currentUsername || "")
  const [email, setEmail] = useState(userEmail || "")
  const [fullName, setFullName] = useState("")
  const [bio, setBio] = useState("")
  const [profileImage, setProfileImage] = useState<string | null>(null)
  const [emailVerified, setEmailVerified] = useState<boolean>(false)
  const [loading, setLoading] = useState(false)
  const [imageLoading, setImageLoading] = useState(false)
  const [error, setError] = useState("")
  const [success, setSuccess] = useState("")

  // OTP verification panel state
  const [showOtpBox, setShowOtpBox] = useState(false)
  const [otpCode, setOtpCode] = useState("")
  const [otpLoading, setOtpLoading] = useState(false)
  const [otpInfo, setOtpInfo] = useState("")
  const [otpError, setOtpError] = useState("")

  useEffect(() => {
    document.title = "Profile — Nexus Chat"
  }, [])

  useEffect(() => {
    let isMounted = true
    const fetchMe = async () => {
      if (!token) return
      try {
        const data = await getProfile()
        if (!isMounted) return
        if (data.full_name || data.display_name) setFullName(data.full_name || data.display_name)
        if (data.bio) setBio(data.bio)
        if (data.username) setUsername(data.username)
        if (data.email) setEmail(data.email)
        if (data.profile_image || data.avatar_url) {
          setProfileImage(data.profile_image || data.avatar_url)
        }
        setEmailVerified(Boolean(data.email_verified))
      } catch (e) {
        console.error("Failed to fetch profile", e)
      }
    }
    fetchMe()
    return () => {
      isMounted = false
    }
  }, [token])

  useEffect(() => {
    if (success) {
      const timer = setTimeout(() => setSuccess(""), 3500)
      return () => clearTimeout(timer)
    }
  }, [success])

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setError("")
    setSuccess("")

    const trimmedUsername = username.trim()
    if (trimmedUsername && !/^[a-zA-Z0-9_-]{3,30}$/.test(trimmedUsername)) {
      setError("Username must be 3–30 characters using letters, numbers, underscores, or hyphens.")
      return
    }

    setLoading(true)

    try {
      if (!token) throw new Error("Not authenticated")
      await updateProfile(trimmedUsername || undefined, undefined, fullName.trim() || undefined, bio)
      login(token, email || userEmail, fullName.trim() || trimmedUsername || currentUsername)
      setSuccess("Profile saved successfully")
    } catch (err: unknown) {
      setError(extractApiError(err, "Failed to update profile. Please try again."))
    } finally {
      setLoading(false)
    }
  }

  const handleImageUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (!file || !token) return

    const validation = validateAvatarFile(file)
    if (!validation.valid) {
      setError(validation.error || "Invalid image file")
      e.target.value = ""
      return
    }

    const previewUrl = URL.createObjectURL(file)
    const previousImage = profileImage
    setProfileImage(previewUrl)
    setImageLoading(true)
    setError("")
    setSuccess("")

    try {
      let finalAvatarUrl = ""
      try {
        const uploadRes = await uploadFile({ file, purpose: "avatar" })
        finalAvatarUrl = uploadRes.download_url || uploadRes.url || ""
      } catch (s3Err) {
        console.warn("S3 presign avatar upload fallback to multipart:", s3Err)
        const data = await uploadAvatar(file)
        finalAvatarUrl = data.profile_image || data.avatar_url || ""
      }

      if (finalAvatarUrl) {
        setProfileImage(`${finalAvatarUrl}?t=${Date.now()}`)
        setSuccess("Profile photo updated")
      }
    } catch (err: unknown) {
      setProfileImage(previousImage)
      setError(extractApiError(err, "Failed to upload profile photo. Please try again."))
    } finally {
      setImageLoading(false)
      e.target.value = ""
    }
  }

  const handleSendOtp = async () => {
    setOtpError("")
    setOtpInfo("")
    setOtpLoading(true)
    try {
      const res = await sendVerificationOtp(email || userEmail)
      setShowOtpBox(true)
      setOtpInfo(res.message || "A 6-digit verification code has been sent to your email.")
    } catch (err: unknown) {
      setOtpError(extractApiError(err, "Could not send verification code."))
    } finally {
      setOtpLoading(false)
    }
  }

  const handleVerifyOtp = async (e: React.FormEvent) => {
    e.preventDefault()
    setOtpError("")
    const cleanCode = otpCode.replace(/\D/g, "")
    if (cleanCode.length !== 6) {
      setOtpError("Please enter the 6-digit code.")
      return
    }
    setOtpLoading(true)
    try {
      await verifyEmailOtp(email || userEmail, cleanCode)
      setEmailVerified(true)
      setShowOtpBox(false)
      setOtpCode("")
      setOtpInfo("")
      setSuccess("Email address verified")
    } catch (err: unknown) {
      setOtpError(extractApiError(err, "Invalid or expired verification code."))
    } finally {
      setOtpLoading(false)
    }
  }

  return (
    <div className="min-h-screen bg-nexus-bg text-nexus-text">
      {/* Top bar */}
      <header className="h-14 border-b border-nexus-border/80 bg-nexus-header/80 backdrop-blur-sm px-6 flex items-center justify-between sticky top-0 z-20">
        <div className="flex items-center gap-3">
          <IconButton label="Back to Chat" size="sm" onClick={() => navigate("/chat")}>
            <ArrowLeft className="w-4 h-4" />
          </IconButton>
          <NexusLogo size="xs" showWordmark />
          <span className="text-nexus-border select-none">/</span>
          <span className="text-sm font-medium text-nexus-text">Profile</span>
        </div>
      </header>

      <div className="max-w-2xl mx-auto px-6 py-8 space-y-6">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-nexus-text">Profile</h1>
          <p className="text-sm text-nexus-muted mt-1">
            Manage your identity, avatar, and email verification across Nexus workspaces.
          </p>
        </div>

        <Card className="overflow-hidden">
          {/* Subtle top header strip + avatar row */}
          <div className="relative px-6 pt-6 pb-5 border-b border-nexus-border/80 bg-gradient-to-b from-nexus-surface/60 to-transparent">
            <div className="flex flex-col sm:flex-row sm:items-center gap-4">
              <label className="relative group cursor-pointer w-fit">
                <NexusAvatar
                  src={profileImage ? getImageUrl(profileImage) : undefined}
                  name={fullName || username || email || "User"}
                  size="xl"
                  className="ring-2 ring-nexus-border group-hover:ring-nexus-primary/60 transition-all rounded-full"
                />
                <span className="absolute inset-0 rounded-full bg-black/50 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center text-white">
                  {imageLoading ? (
                    <Loader2 className="w-5 h-5 animate-spin" />
                  ) : (
                    <Camera className="w-5 h-5" />
                  )}
                </span>
                <input
                  type="file"
                  className="hidden"
                  accept="image/jpeg,image/png,image/webp,image/gif"
                  onChange={handleImageUpload}
                  disabled={imageLoading}
                />
              </label>

              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <p className="text-base font-semibold text-nexus-text truncate">
                    {fullName || username || "Your profile"}
                  </p>
                  {emailVerified ? (
                    <span className="inline-flex items-center gap-1 rounded-full bg-nexus-success/10 border border-nexus-success/30 px-2 py-0.5 text-[11px] font-medium text-nexus-success">
                      <ShieldCheck className="w-3 h-3" />
                      Verified
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1 rounded-full bg-nexus-warning/10 border border-nexus-warning/30 px-2 py-0.5 text-[11px] font-medium text-nexus-warning">
                      <ShieldAlert className="w-3 h-3" />
                      Unverified
                    </span>
                  )}
                </div>
                {email && <p className="text-[13px] text-nexus-muted truncate mt-0.5">{email}</p>}

                <div className="flex flex-wrap items-center gap-2 mt-3">
                  <label className="inline-flex items-center gap-1.5 h-8 px-3 rounded-lg border border-nexus-border bg-nexus-card hover:bg-nexus-hover text-xs font-medium text-nexus-text cursor-pointer transition-colors">
                    {imageLoading ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin text-nexus-muted" />
                    ) : (
                      <Camera className="w-3.5 h-3.5 text-nexus-muted" />
                    )}
                    <span>{imageLoading ? "Uploading..." : "Change photo"}</span>
                    <input
                      type="file"
                      className="hidden"
                      accept="image/jpeg,image/png,image/webp,image/gif"
                      onChange={handleImageUpload}
                      disabled={imageLoading}
                    />
                  </label>

                  {!emailVerified && (
                    <button
                      type="button"
                      disabled={otpLoading}
                      onClick={handleSendOtp}
                      className="inline-flex items-center gap-1.5 h-8 px-3 rounded-lg border border-nexus-primary/40 bg-nexus-primary/10 hover:bg-nexus-primary/15 text-xs font-medium text-nexus-accent transition-colors disabled:opacity-50"
                    >
                      <Mail className="w-3.5 h-3.5" />
                      <span>{otpLoading ? "Sending code..." : "Verify email"}</span>
                    </button>
                  )}
                </div>
              </div>
            </div>

            {/* Inline OTP Verification Box */}
            {showOtpBox && !emailVerified && (
              <form
                onSubmit={handleVerifyOtp}
                className="mt-4 rounded-xl border border-nexus-border bg-nexus-bg/90 p-4 space-y-3"
              >
                <div className="flex items-center justify-between">
                  <p className="text-xs font-semibold text-nexus-text flex items-center gap-1.5">
                    <KeyRound className="w-3.5 h-3.5 text-nexus-accent" />
                    Enter 6-digit email verification code
                  </p>
                  <button
                    type="button"
                    onClick={handleSendOtp}
                    disabled={otpLoading}
                    className="text-xs text-nexus-accent hover:underline font-medium disabled:opacity-50"
                  >
                    Resend code
                  </button>
                </div>

                {otpInfo && <p className="text-xs text-nexus-muted">{otpInfo}</p>}
                {otpError && (
                  <p role="alert" className="text-xs text-nexus-danger">
                    {otpError}
                  </p>
                )}

                <div className="flex flex-col sm:flex-row gap-2">
                  <input
                    type="text"
                    inputMode="numeric"
                    maxLength={6}
                    value={otpCode}
                    onChange={(e) => setOtpCode(e.target.value.replace(/\D/g, "").slice(0, 6))}
                    placeholder="000000"
                    className="h-9 flex-1 rounded-lg bg-nexus-input border border-nexus-border px-3 font-mono text-sm tracking-[0.25em] text-nexus-text placeholder:text-nexus-muted/50 focus:outline-none focus:border-nexus-primary/60 focus:ring-2 focus:ring-nexus-primary/15"
                  />
                  <NexusButton
                    type="submit"
                    size="sm"
                    loading={otpLoading}
                    disabled={otpLoading || otpCode.length !== 6}
                  >
                    Verify Code
                  </NexusButton>
                </div>
              </form>
            )}
          </div>

          <form onSubmit={handleSubmit}>
            <div className="p-6 space-y-4">
              {error && (
                <div
                  role="alert"
                  className="text-[13px] text-nexus-danger bg-nexus-danger/5 border border-nexus-danger/30 rounded-lg px-3.5 py-2.5"
                >
                  {error}
                </div>
              )}
              {success && (
                <div
                  role="status"
                  className="text-[13px] text-nexus-success bg-nexus-success/10 border border-nexus-success/30 rounded-lg px-3.5 py-2.5 flex items-center gap-2"
                >
                  <Check className="w-4 h-4 shrink-0" />
                  <span>{success}</span>
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <NexusInput
                  label="Full name"
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                  placeholder="Your full name"
                />
                <div>
                  <NexusInput
                    label="Username"
                    value={username}
                    onChange={(e) => setUsername(e.target.value)}
                    placeholder="e.g. rajat_malik"
                  />
                  <p className="text-[11px] text-nexus-muted mt-1">
                    3–30 characters: letters, numbers, _ or -
                  </p>
                </div>
              </div>

              <div>
                <NexusInput
                  label="Email"
                  type="email"
                  value={email}
                  readOnly
                  disabled
                  placeholder="you@company.com"
                />
                <p className="text-[11px] text-nexus-muted mt-1">
                  Account email is locked for security.
                </p>
              </div>

              <div>
                <label
                  htmlFor="profile-bio"
                  className="block text-[13px] font-medium text-nexus-text mb-1.5"
                >
                  Bio
                </label>
                <textarea
                  id="profile-bio"
                  value={bio}
                  onChange={(e) => setBio(e.target.value)}
                  className="w-full rounded-lg bg-nexus-input border border-nexus-border px-3 py-2 text-nexus-text text-sm placeholder:text-nexus-muted/70 focus:outline-none focus:border-nexus-primary/60 focus:ring-2 focus:ring-nexus-primary/15 transition-colors h-24 resize-none"
                  placeholder="Tell your team a bit about what you're working on..."
                />
              </div>
            </div>

            <div className="px-6 py-3.5 border-t border-nexus-border/80 bg-nexus-surface/30 flex items-center justify-between gap-3">
              <span className="text-xs text-nexus-muted">Changes sync across all workspaces</span>
              <NexusButton type="submit" disabled={loading} loading={loading}>
                Save Changes
              </NexusButton>
            </div>
          </form>
        </Card>
      </div>
    </div>
  )
}
