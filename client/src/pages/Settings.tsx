import { useState, useEffect } from "react"
import { useNavigate } from "react-router-dom"
import { useAuthStore } from "../stores/authStore"
import { useThemeStore } from "../stores/themeStore"
import { useWorkspace } from "../context/WorkspaceContext"
import { getProfile, updateProfile, deleteAccount } from "../api/auth"
import { getImageUrl } from "../api/config"
import {
  ArrowLeft,
  Key,
  Lock,
  Bell,
  Palette,
  Shield,
  LogOut,
  Check,
} from "lucide-react"
import Card from "../components/ui/Card"
import NexusAvatar from "../components/ui/NexusAvatar"
import NexusButton from "../components/ui/NexusButton"
import NexusBadge from "../components/ui/NexusBadge"
import IconButton from "../components/ui/IconButton"
import Switch from "../components/ui/Switch"
import Modal from "../components/Modal"

type Section = "account" | "privacy" | "notifications" | "appearance"

export default function Settings() {
  const { logout, token } = useAuthStore()
  const { username } = useWorkspace()
  const { theme, setTheme } = useThemeStore()
  const navigate = useNavigate()

  const [activeSection, setActiveSection] = useState<Section>("account")
  const [isPrivate, setIsPrivate] = useState(false)
  const [showDeleteModal, setShowDeleteModal] = useState(false)
  const [profileImage, setProfileImage] = useState<string | null>(null)
  const [savingPrivacy, setSavingPrivacy] = useState(false)
  const [privacyUpdatedMessage, setPrivacyUpdatedMessage] = useState(false)

  const [notifications, setNotifications] = useState({
    mentions: true,
    directMessages: true,
    groupInvites: true,
  })

  useEffect(() => {
    document.title = "Settings — Nexus Chat"
  }, [])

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
                onClick={() => setActiveSection(item.id)}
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
        <div className="max-w-2xl px-6 md:px-8 py-8">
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
