import { lazy, Suspense, useRef, useEffect, useState, useCallback } from "react"
import { Routes, Route, Navigate, useLocation, useNavigate } from "react-router-dom"
import { useAuthStore } from "./stores/authStore"
import { useToast } from "./hooks/useToast"
import { useWorkspace } from "./context/WorkspaceContext"
import { useCommandPaletteStore } from "./stores/commandPaletteStore"
import CommandPalette from "./components/CommandPalette"
import Modal from "./components/Modal"
import NexusButton from "./components/ui/NexusButton"
import NexusInput from "./components/ui/NexusInput"
import NexusToast from "./components/ui/NexusToast"
import type { Toast } from "./components/ui/NexusToast"
import gsap from "gsap"

const Login = lazy(() => import("./pages/Login"))
const Signup = lazy(() => import("./pages/Signup"))
const ForgotPassword = lazy(() => import("./pages/ForgotPassword"))
const Chat = lazy(() => import("./pages/Chat"))
const Profile = lazy(() => import("./pages/Profile"))
const Landing = lazy(() => import("./pages/Landing"))
const Onboarding = lazy(() => import("./pages/Onboarding"))
const Settings = lazy(() => import("./pages/Settings"))


function LoadingFallback() {
  return (
    <div className="flex h-screen w-full items-center justify-center bg-nexus-bg" role="status" aria-live="polite">
      <div className="flex flex-col items-center gap-2.5">
        <div className="h-6 w-6 animate-spin rounded-full border-2 border-nexus-primary border-t-transparent" />
        <p className="text-nexus-muted text-[13px]">Loading...</p>
      </div>
    </div>
  )
}

// Page transition wrapper
function PageTransition({ children }: { children: React.ReactNode }) {
  const ref = useRef<HTMLDivElement>(null)
  const location = useLocation()

  useEffect(() => {
    const el = ref.current
    if (!el) return
    const prefersReduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches
    if (prefersReduced) return

    gsap.fromTo(
      el,
      { opacity: 0 },
      { opacity: 1, duration: 0.15, ease: "power2.out" }
    )
  }, [location.pathname])

  return <div ref={ref}>{children}</div>
}

export default function App() {
  const navigate = useNavigate()
  const { token, isLoading, logout } = useAuthStore()
  const { toasts, dismissToast } = useToast()
  const {
    groups,
    directChats,
    activeGroupId,
    setActiveGroupId,
    setActiveChatId,
    selectDirectChat,
    createGroup,
    createChat,
    joinGroup,
  } = useWorkspace()

  const { isOpen: isCommandPaletteOpen, close: closeCommandPalette } = useCommandPaletteStore()
  const [paletteModal, setPaletteModal] = useState<"group" | "chat" | "join" | null>(null)
  const [paletteInput, setPaletteInput] = useState("")

  const isAuthenticated = Boolean(!isLoading && token)

  // Global ⌘K / Ctrl+K shortcut active on all pages (/, /chat, /settings, /profile)
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key === "k") {
        e.preventDefault()
        if (isAuthenticated) {
          useCommandPaletteStore.getState().toggle()
        }
      }
    }
    window.addEventListener("keydown", handleKeyDown)
    return () => window.removeEventListener("keydown", handleKeyDown)
  }, [isAuthenticated])

  const handleCommandPaletteSelectGroup = useCallback(
    (groupId: string) => {
      setActiveGroupId(groupId)
      navigate("/chat")
    },
    [setActiveGroupId, navigate]
  )

  const handleCommandPaletteSelectChat = useCallback(
    (chatId: string) => {
      setActiveChatId(chatId)
      navigate("/chat")
    },
    [setActiveChatId, navigate]
  )

  const handleCommandPaletteSelectDirectChat = useCallback(
    (chatId: string) => {
      selectDirectChat(chatId)
      navigate("/chat")
    },
    [selectDirectChat, navigate]
  )

  const handleCommandPaletteNavigate = useCallback(
    (path: string) => {
      navigate(path)
    },
    [navigate]
  )

  const handleCommandPaletteAction = useCallback(
    (action: string) => {
      if (action === "logout") {
        logout()
        navigate("/login")
      } else if (action === "new-chat") {
        navigate("/chat")
        setPaletteModal("chat")
        setPaletteInput("")
      } else if (action === "new-group") {
        navigate("/chat")
        setPaletteModal("group")
        setPaletteInput("")
      } else if (action === "join-group") {
        navigate("/chat")
        setPaletteModal("join")
        setPaletteInput("")
      }
    },
    [logout, navigate]
  )

  const handlePaletteSubmit = useCallback(async () => {
    if (!paletteInput.trim()) return
    try {
      if (paletteModal === "group") {
        await createGroup(paletteInput.trim())
      } else if (paletteModal === "chat") {
        await createChat(paletteInput.trim())
      } else if (paletteModal === "join") {
        await joinGroup(paletteInput.trim())
      }
      navigate("/chat")
    } catch (err) {
      console.error("Failed palette action:", err)
    } finally {
      setPaletteModal(null)
      setPaletteInput("")
    }
  }, [paletteInput, paletteModal, createGroup, createChat, joinGroup, navigate])

  if (isLoading) {
    return <LoadingFallback />
  }

  return (
    <>
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:top-4 focus:left-4 focus:z-[9999] focus:px-4 focus:py-2 focus:bg-nexus-primary focus:text-white focus:rounded-md focus:shadow-popover"
      >
        Skip to content
      </a>

      <Suspense fallback={<LoadingFallback />}>
        <Routes>
          <Route
            path="/"
            element={
              <PageTransition>
                {isAuthenticated ? <Navigate to="/chat" /> : <Landing />}
              </PageTransition>
            }
          />
          <Route
            path="/login"
            element={
              <PageTransition>
                {isAuthenticated ? <Navigate to="/chat" /> : <Login />}
              </PageTransition>
            }
          />
          <Route
            path="/signup"
            element={
              <PageTransition>
                {isAuthenticated ? <Navigate to="/chat" /> : <Signup />}
              </PageTransition>
            }
          />
          <Route
            path="/forgot-password"
            element={
              <PageTransition>
                {isAuthenticated ? <Navigate to="/chat" /> : <ForgotPassword />}
              </PageTransition>
            }
          />
          <Route
            path="/onboarding"
            element={
              <PageTransition>
                {isLoading ? <LoadingFallback /> : isAuthenticated ? <Onboarding /> : <Navigate to="/" />}
              </PageTransition>
            }
          />
          <Route
            path="/chat"
            element={
              <PageTransition>
                {isLoading ? <LoadingFallback /> : isAuthenticated ? <Chat /> : <Navigate to="/" />}
              </PageTransition>
            }
          />
          <Route
            path="/profile"
            element={
              <PageTransition>
                {isLoading ? <LoadingFallback /> : isAuthenticated ? <Profile /> : <Navigate to="/" />}
              </PageTransition>
            }
          />
          <Route
            path="/settings"
            element={
              <PageTransition>
                {isLoading ? <LoadingFallback /> : isAuthenticated ? <Settings /> : <Navigate to="/" />}
              </PageTransition>
            }
          />

          <Route path="*" element={<Navigate to="/" />} />
        </Routes>
      </Suspense>

      {/* Global Command Palette (⌘K) */}
      {isAuthenticated && (
        <>
          <CommandPalette
            isOpen={isCommandPaletteOpen}
            onClose={closeCommandPalette}
            groups={groups}
            directChats={directChats}
            activeGroupId={activeGroupId}
            onSelectGroup={handleCommandPaletteSelectGroup}
            onSelectChat={handleCommandPaletteSelectChat}
            onSelectDirectChat={handleCommandPaletteSelectDirectChat}
            onNavigate={handleCommandPaletteNavigate}
            onAction={handleCommandPaletteAction}
          />

          {/* Creation/Join Modals triggered by Command Palette */}
          <Modal
            isOpen={paletteModal !== null}
            onClose={() => setPaletteModal(null)}
            size="sm"
            title={
              paletteModal === "group"
                ? "Create Workspace"
                : paletteModal === "chat"
                ? "New Channel"
                : paletteModal === "join"
                ? "Join Group"
                : ""
            }
            footer={
              <>
                <NexusButton variant="secondary" onClick={() => setPaletteModal(null)}>
                  Cancel
                </NexusButton>
                <NexusButton
                  type="submit"
                  form="palette-modal-form"
                  variant="primary"
                  disabled={!paletteInput.trim()}
                >
                  {paletteModal === "join" ? "Join" : "Create"}
                </NexusButton>
              </>
            }
          >
            <form
              id="palette-modal-form"
              onSubmit={(e) => {
                e.preventDefault()
                handlePaletteSubmit()
              }}
              className="space-y-3"
            >
              {paletteModal === "join" && (
                <p className="text-[13px] text-nexus-muted">
                  Enter an invite code (e.g. from workspace settings or another member) to join an existing group.
                </p>
              )}
              <NexusInput
                autoFocus
                type="text"
                aria-label={
                  paletteModal === "group"
                    ? "Group Name"
                    : paletteModal === "chat"
                    ? "Chat Title"
                    : "Invite Code"
                }
                placeholder={
                  paletteModal === "group"
                    ? "Group Name..."
                    : paletteModal === "chat"
                    ? "Chat Title..."
                    : "Invite Code (e.g. NX7K-Q2R9)"
                }
                value={paletteInput}
                onChange={(e) => setPaletteInput(e.target.value)}
              />
            </form>
          </Modal>
        </>
      )}

      {/* Toast container */}
      <div
        role="region"
        aria-label="Notifications"
        className="fixed top-4 right-4 z-[100] flex flex-col gap-2"
      >
        {toasts.map((toast: Toast) => (
          <NexusToast key={toast.id} toast={toast} onDismiss={dismissToast} />
        ))}
      </div>
    </>
  )
}
