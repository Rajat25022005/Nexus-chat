import { useState, useEffect } from "react"
import { useNavigate } from "react-router-dom"
import { useAuthStore } from "../stores/authStore"
import { useWorkspace } from "../context/WorkspaceContext"
import { updateProfile, getProfile, uploadAvatar } from "../api/auth"
import { uploadFile } from "../api/files"
import { getImageUrl } from "../api/config"
import { validateAvatarFile } from "../lib/fileSecurity"
import { ArrowLeft, Camera, Check, Loader2 } from "lucide-react"
import NexusButton from "../components/ui/NexusButton"
import NexusInput from "../components/ui/NexusInput"
import NexusAvatar from "../components/ui/NexusAvatar"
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
  const [loading, setLoading] = useState(false)
  const [imageLoading, setImageLoading] = useState(false)
  const [error, setError] = useState("")
  const [success, setSuccess] = useState("")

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
        if (data.full_name) setFullName(data.full_name)
        if (data.bio) setBio(data.bio)
        if (data.username) setUsername(data.username)
        if (data.email) setEmail(data.email)
        if (data.profile_image) setProfileImage(data.profile_image)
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
      const timer = setTimeout(() => setSuccess(""), 3000)
      return () => clearTimeout(timer)
    }
  }, [success])

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setError("")
    setSuccess("")
    setLoading(true)

    try {
      if (!token) throw new Error("Not authenticated")
      await updateProfile(username, email, fullName, bio)
      login(token, email || userEmail, username || currentUsername)
      setSuccess("Profile updated")
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Failed to update profile")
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
        setSuccess("Avatar updated successfully")
      }
    } catch (err: unknown) {
      setProfileImage(previousImage)
      setError(err instanceof Error ? err.message : "Failed to upload image")
    } finally {
      setImageLoading(false)
      e.target.value = ""
    }
  }

  return (
    <div className="min-h-screen bg-nexus-bg text-nexus-text">
      <div className="max-w-2xl mx-auto px-6 py-8">
        {/* Header */}
        <div className="flex items-center gap-2.5 mb-6">
          <IconButton label="Back to Chat" size="sm" onClick={() => navigate("/chat")}>
            <ArrowLeft className="w-4 h-4" />
          </IconButton>
          <div>
            <h1 className="text-xl font-semibold text-nexus-text">Profile</h1>
            <p className="text-sm text-nexus-muted">
              Manage how your name and details appear across workspaces.
            </p>
          </div>
        </div>

        <Card>
          {/* Avatar row */}
          <div className="px-6 py-5 border-b border-nexus-border flex items-center gap-4">
            <NexusAvatar
              src={profileImage ? getImageUrl(profileImage) : undefined}
              name={fullName || username || email || "User"}
              size="xl"
            />
            <div className="min-w-0 flex-1">
              <p className="text-sm font-semibold text-nexus-text truncate">
                {fullName || username || "Your profile"}
              </p>
              {email && <p className="text-[13px] text-nexus-muted truncate mb-2.5">{email}</p>}
              <label className="inline-flex items-center gap-1.5 h-7 px-2.5 rounded-md border border-nexus-border bg-nexus-card hover:bg-nexus-hover text-xs font-medium text-nexus-text cursor-pointer transition-colors">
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
            </div>
          </div>

          <form onSubmit={handleSubmit}>
            <div className="p-6 space-y-4">
              {error && (
                <div
                  role="alert"
                  className="text-[13px] text-nexus-danger bg-nexus-danger/5 border border-nexus-danger/30 rounded-md px-3 py-2"
                >
                  {error}
                </div>
              )}
              {success && (
                <div
                  role="status"
                  className="text-[13px] text-nexus-success bg-nexus-success/5 border border-nexus-success/30 rounded-md px-3 py-2 flex items-center gap-2"
                >
                  <Check className="w-4 h-4 shrink-0" />
                  <span>{success}</span>
                </div>
              )}

              <NexusInput
                label="Full name"
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
                placeholder="Your full name"
              />
              <NexusInput
                label="Username"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                placeholder="username"
              />
              <NexusInput
                label="Email"
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="you@company.com"
              />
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
                  className="w-full rounded-md bg-nexus-input border border-nexus-border px-3 py-2 text-nexus-text text-sm placeholder:text-nexus-muted/70 focus:outline-none focus:border-nexus-primary/60 focus:ring-2 focus:ring-nexus-primary/15 transition-colors h-20 resize-none"
                  placeholder="Tell us about yourself..."
                />
              </div>
            </div>

            <div className="px-6 py-3 border-t border-nexus-border flex justify-end">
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
