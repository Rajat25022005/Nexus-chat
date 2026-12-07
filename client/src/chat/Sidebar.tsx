import { useState, useCallback, useMemo, useRef, useEffect } from "react"
import { useNavigate } from "react-router-dom"
import {
  Settings,
  Plus,
  ChevronDown,
  ChevronRight,
  LogOut,
  User,
  Sun,
  Moon,
  Search,
  Check,
  Link2,
  Copy,
  Trash2,
  X,
  FolderPlus,
} from "lucide-react"
import { useAuthStore } from "../stores/authStore"
import { useThemeStore } from "../stores/themeStore"
import { usePresenceStore } from "../stores/presenceStore"
import { useCommandPaletteStore } from "../stores/commandPaletteStore"
import { useWorkspace } from "../context/WorkspaceContext"
import { decodeToken } from "../lib/token"
import { getImageUrl } from "../api/config"
import { getInitials } from "../lib/avatar"
import Modal from "../components/Modal"
import NexusAvatar from "../components/ui/NexusAvatar"
import NexusButton from "../components/ui/NexusButton"
import NexusInput from "../components/ui/NexusInput"
import NexusLogo from "../components/ui/NexusLogo"
import ChannelIcon from "../components/ui/ChannelIcon"
import IconButton from "../components/ui/IconButton"
import type { Group, DirectChat } from "../types"

type Props = {
  groups: Group[]
  directChats?: DirectChat[]
  activeGroupId: string
  activeChatId: string
  onlineUserIds?: Set<string>
  onSelectGroup: (id: string) => void
  onSelectChat: (id: string) => void
  onSelectDirectChat?: (id: string) => void
  onOpenUserSearch?: () => void
  onNewGroup: (name: string) => void
  onNewChat: (title: string) => void
  onJoinGroup: (groupId: string) => void
  onDeleteGroup: (id: string) => void
  onDeleteChat: (groupId: string, chatId: string) => void
  onDeleteDirectChat?: (chatId: string) => void
  userEmail: string
}

export default function Sidebar({
  groups,
  directChats = [],
  activeGroupId,
  activeChatId,
  onlineUserIds,
  onSelectGroup,
  onSelectChat,
  onSelectDirectChat,
  onOpenUserSearch,
  onNewGroup,
  onNewChat,
  onJoinGroup,
  onDeleteGroup,
  onDeleteChat,
  onDeleteDirectChat,
  userEmail,
}: Props) {
  const navigate = useNavigate()
  const { logout, token, username } = useAuthStore()
  const { resolvedTheme, toggleTheme } = useThemeStore()
  const storeOnlineUsers = usePresenceStore((s) => s.onlineUserIds)
  const openCommandPalette = useCommandPaletteStore((s) => s.open)
  const { profileImage } = useWorkspace()
  const activeOnlineSet = onlineUserIds || storeOnlineUsers

  const currentUserId = useMemo(() => {
    const decoded = decodeToken(token)
    return decoded?.user_id || decoded?.sub || ""
  }, [token])

  const activeGroup = useMemo(
    () => groups.find((g) => g.id === activeGroupId) || groups[0] || null,
    [groups, activeGroupId]
  )

  const [showSwitcher, setShowSwitcher] = useState(false)
  const [copiedInvite, setCopiedInvite] = useState(false)
  const [modalType, setModalType] = useState<"group" | "chat" | "join" | null>(null)
  const [inputValue, setInputValue] = useState("")
  const [channelsCollapsed, setChannelsCollapsed] = useState(false)
  const [dmCollapsed, setDmCollapsed] = useState(false)

  const switcherRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!showSwitcher) return
    const handleMouseDown = (e: MouseEvent) => {
      if (switcherRef.current && !switcherRef.current.contains(e.target as Node)) {
        setShowSwitcher(false)
      }
    }
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setShowSwitcher(false)
      }
    }
    window.addEventListener("mousedown", handleMouseDown)
    window.addEventListener("keydown", handleKeyDown)
    return () => {
      window.removeEventListener("mousedown", handleMouseDown)
      window.removeEventListener("keydown", handleKeyDown)
    }
  }, [showSwitcher])

  const openModal = useCallback((type: "group" | "chat" | "join") => {
    setModalType(type)
    setInputValue("")
    setShowSwitcher(false)
  }, [])

  const handleModalSubmit = useCallback(() => {
    if (!inputValue.trim()) return
    if (modalType === "group") onNewGroup(inputValue)
    else if (modalType === "chat") onNewChat(inputValue)
    else if (modalType === "join") onJoinGroup(inputValue)
    setModalType(null)
  }, [inputValue, modalType, onNewGroup, onNewChat, onJoinGroup])

  const handleCopyInvite = useCallback((code: string) => {
    navigator.clipboard.writeText(code)
    setCopiedInvite(true)
    setTimeout(() => setCopiedInvite(false), 1500)
  }, [])

  const isActivePersonal = Boolean(activeGroup?.id.startsWith("personal_"))
  const isActiveOwner = Boolean(
    activeGroup &&
      ((activeGroup.owner_id && currentUserId && activeGroup.owner_id === currentUserId) ||
        (activeGroup.user_id &&
          (activeGroup.user_id === userEmail || (currentUserId && activeGroup.user_id === currentUserId))))
  )

  return (
    <div className="flex h-full w-[260px] flex-col border-r border-nexus-border bg-nexus-sidebar relative z-40">
      {/* Workspace switcher header */}
      <div ref={switcherRef} className="h-[52px] px-3 border-b border-nexus-border/80 shrink-0 flex items-center relative">
        <button
          type="button"
          aria-haspopup="menu"
          aria-expanded={showSwitcher}
          aria-label="Switch workspace"
          onClick={() => setShowSwitcher((prev) => !prev)}
          className="w-full h-9 px-2 rounded-lg flex items-center gap-2.5 hover:bg-nexus-hover/80 transition-colors text-left group/ws"
        >
          {activeGroup ? (
            isActivePersonal ? (
              <NexusLogo size="sm" />
            ) : (
              <div className="w-6 h-6 rounded-md bg-gradient-to-br from-[#E03C31] to-[#991B1B] text-white flex items-center justify-center text-[10px] font-semibold tracking-tight shrink-0 select-none shadow-sm ring-1 ring-inset ring-white/15">
                {getInitials(activeGroup.name)}
              </div>
            )
          ) : (
            <NexusLogo size="sm" />
          )}

          <div className="min-w-0 flex-1">
            <span className="block text-[14px] font-semibold tracking-tight text-nexus-text truncate leading-tight">
              {activeGroup ? activeGroup.name : "Nexus"}
            </span>
          </div>
          <ChevronDown className="w-3.5 h-3.5 text-nexus-muted group-hover/ws:text-nexus-text transition-colors shrink-0" />
        </button>

        {showSwitcher && (
          <div
            role="menu"
            aria-label="Workspaces"
            className="nx-menu absolute left-2 right-2 top-full mt-1 z-50"
          >
            {groups.map((group) => {
              const isPersonal = group.id.startsWith("personal_")
              const isCurrent = group.id === activeGroup?.id
              return (
                <button
                  key={group.id}
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    onSelectGroup(group.id)
                    setShowSwitcher(false)
                  }}
                  className="nx-menu-item"
                >
                  {isPersonal ? (
                    <div className="w-5 h-5 rounded-md bg-nexus-surface text-nexus-muted flex items-center justify-center shrink-0">
                      <User className="w-3 h-3" />
                    </div>
                  ) : (
                    <NexusAvatar shape="square" size="xs" name={group.name} />
                  )}
                  <span className="truncate flex-1 text-left">{group.name}</span>
                  {isCurrent && <Check className="w-3.5 h-3.5 text-nexus-accent shrink-0" />}
                </button>
              )
            })}

            {groups.length > 0 && <div className="nx-menu-separator" role="separator" />}

            <button
              type="button"
              role="menuitem"
              onClick={() => openModal("group")}
              className="nx-menu-item"
            >
              <Plus className="w-3.5 h-3.5 text-nexus-muted shrink-0" />
              <span>Create workspace</span>
            </button>

            <button
              type="button"
              role="menuitem"
              onClick={() => openModal("join")}
              className="nx-menu-item"
            >
              <Link2 className="w-3.5 h-3.5 text-nexus-muted shrink-0" />
              <span>Join workspace</span>
            </button>

            {activeGroup && !isActivePersonal && activeGroup.invite_code && (
              <button
                type="button"
                role="menuitem"
                onClick={() => handleCopyInvite(activeGroup.invite_code!)}
                className="nx-menu-item"
              >
                {copiedInvite ? (
                  <Check className="w-3.5 h-3.5 text-nexus-success shrink-0" />
                ) : (
                  <Copy className="w-3.5 h-3.5 text-nexus-muted shrink-0" />
                )}
                <span className="truncate flex-1 text-left">
                  {copiedInvite ? (
                    "Copied"
                  ) : (
                    <>
                      Copy invite code{" "}
                      <span className="font-mono text-nexus-muted">{activeGroup.invite_code}</span>
                    </>
                  )}
                </span>
              </button>
            )}

            {activeGroup && isActiveOwner && !isActivePersonal && (
              <>
                <div className="nx-menu-separator" role="separator" />
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    onDeleteGroup(activeGroup.id)
                    setShowSwitcher(false)
                  }}
                  className="nx-menu-item-danger"
                >
                  <Trash2 className="w-3.5 h-3.5 shrink-0" />
                  <span>Delete workspace</span>
                </button>
              </>
            )}
          </div>
        )}
      </div>

      {/* Search trigger */}
      <div className="mx-3 mt-3">
        <button
          type="button"
          onClick={openCommandPalette}
          aria-label="Search channels, workspaces, or actions"
          className="w-full h-8 px-2.5 rounded-lg border border-nexus-border/80 bg-nexus-input/80 text-[13px] text-nexus-muted hover:text-nexus-text hover:border-nexus-muted/50 hover:bg-nexus-surface/60 flex items-center gap-2 transition-all"
        >
          <Search className="w-3.5 h-3.5 shrink-0" />
          <span className="text-[12.5px]">Search...</span>
          <kbd className="nx-kbd ml-auto">⌘K</kbd>
        </button>
      </div>

      {/* Channels & Direct Messages */}
      <div className="flex-1 overflow-y-auto px-2.5 py-3.5 scrollbar-thin space-y-5">
        {/* Channels section */}
        <div>
          <div className="flex items-center justify-between px-1.5 mb-1.5">
            <button
              type="button"
              onClick={() => setChannelsCollapsed((p) => !p)}
              aria-label={channelsCollapsed ? "Expand Channels" : "Collapse Channels"}
              className="flex items-center gap-1 text-[11px] font-semibold uppercase tracking-wider text-nexus-muted/85 hover:text-nexus-text transition-colors"
            >
              {channelsCollapsed ? (
                <ChevronRight className="w-3 h-3" />
              ) : (
                <ChevronDown className="w-3 h-3" />
              )}
              <span>Channels</span>
            </button>
            <IconButton label="Create channel" size="sm" onClick={() => openModal("chat")}>
              <Plus className="w-3.5 h-3.5" />
            </IconButton>
          </div>

          {!channelsCollapsed && (
            <div className="space-y-0.5">
              {!activeGroup ? (
                <button
                  type="button"
                  onClick={() => openModal("group")}
                  className="w-full flex items-center gap-2 px-2.5 py-2 rounded-lg border border-dashed border-nexus-border/80 bg-nexus-surface/30 hover:bg-nexus-surface/70 hover:border-nexus-muted/50 text-xs text-nexus-muted hover:text-nexus-text transition-colors text-left"
                >
                  <FolderPlus className="w-3.5 h-3.5 shrink-0 text-nexus-muted" />
                  <span>Create a workspace</span>
                </button>
              ) : activeGroup.chats.length === 0 ? (
                <button
                  type="button"
                  onClick={() => openModal("chat")}
                  className="w-full flex items-center gap-2 px-2.5 py-2 rounded-lg border border-dashed border-nexus-border/80 bg-nexus-surface/30 hover:bg-nexus-surface/70 text-xs text-nexus-muted hover:text-nexus-text transition-colors text-left"
                >
                  <Plus className="w-3.5 h-3.5 shrink-0" />
                  <span>Create first channel</span>
                </button>
              ) : (
                activeGroup.chats.map((chat) => {
                  const isActiveChat = chat.id === activeChatId
                  return (
                    <div
                      key={chat.id}
                      role="button"
                      tabIndex={0}
                      aria-selected={isActiveChat}
                      aria-label={`Channel ${chat.title}`}
                      onClick={() => onSelectChat(chat.id)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" || e.key === " ") {
                          e.preventDefault()
                          onSelectChat(chat.id)
                        }
                      }}
                      className={`
                        relative flex items-center gap-2.5 h-8 px-2.5 rounded-lg text-[13px] cursor-pointer
                        transition-all group/chat
                        ${
                          isActiveChat
                            ? "bg-nexus-surface text-nexus-text font-medium ring-1 ring-inset ring-nexus-border/80 before:content-[''] before:absolute before:left-0 before:top-1.5 before:bottom-1.5 before:w-[2.5px] before:rounded-r-full before:bg-nexus-primary"
                            : "text-nexus-muted hover:bg-nexus-hover/70 hover:text-nexus-text"
                        }
                      `}
                    >
                      <ChannelIcon
                        className={`w-[15px] h-[15px] shrink-0 transition-colors ${
                          isActiveChat
                            ? "text-nexus-text"
                            : "text-nexus-muted/80 group-hover/chat:text-nexus-text"
                        }`}
                      />
                      <span className="truncate flex-1">{chat.title}</span>
                      {(isActiveOwner || isActivePersonal) && (
                        <IconButton
                          label={`Delete chat channel ${chat.title}`}
                          size="sm"
                          onClick={(e) => {
                            e.stopPropagation()
                            onDeleteChat(activeGroup.id, chat.id)
                          }}
                          onKeyDown={(e) => e.stopPropagation()}
                          className="h-6 w-6 opacity-0 group-hover/chat:opacity-100 focus-visible:opacity-100 hover:text-nexus-danger"
                        >
                          <X className="w-3.5 h-3.5" />
                        </IconButton>
                      )}
                    </div>
                  )
                })
              )}
            </div>
          )}
        </div>

        {/* Direct Messages section */}
        <div>
          <div className="flex items-center justify-between px-1.5 mb-1.5">
            <button
              type="button"
              onClick={() => setDmCollapsed((p) => !p)}
              aria-label={dmCollapsed ? "Expand Direct Messages" : "Collapse Direct Messages"}
              className="flex items-center gap-1 text-[11px] font-semibold uppercase tracking-wider text-nexus-muted/85 hover:text-nexus-text transition-colors"
            >
              {dmCollapsed ? (
                <ChevronRight className="w-3 h-3" />
              ) : (
                <ChevronDown className="w-3 h-3" />
              )}
              <span>Direct Messages</span>
            </button>
            <IconButton label="New direct message" size="sm" onClick={onOpenUserSearch}>
              <Plus className="w-3.5 h-3.5" />
            </IconButton>
          </div>

          {!dmCollapsed && (
            <div className="space-y-0.5">
              {directChats.length === 0 ? (
                <p className="px-2.5 py-1.5 text-xs text-nexus-muted/80">No conversations yet</p>
              ) : (
                directChats.map((dc) => {
                  const isActive = dc.chat_id === activeChatId
                  const hasUnread = (dc.unread_count || 0) > 0 && !isActive
                  return (
                    <div
                      key={dc.chat_id}
                      role="button"
                      tabIndex={0}
                      aria-selected={isActive}
                      aria-label={`Direct message with ${dc.recipient.display_name}`}
                      title={dc.recipient.username ? `@${dc.recipient.username}` : undefined}
                      onClick={() =>
                        onSelectDirectChat ? onSelectDirectChat(dc.chat_id) : onSelectChat(dc.chat_id)
                      }
                      onKeyDown={(e) => {
                        if (e.key === "Enter" || e.key === " ") {
                          e.preventDefault()
                          if (onSelectDirectChat) onSelectDirectChat(dc.chat_id)
                          else onSelectChat(dc.chat_id)
                        }
                      }}
                      className={`
                        relative flex items-center gap-2.5 h-8 px-2.5 rounded-lg text-[13px] cursor-pointer
                        transition-all group/dm
                        ${
                          isActive
                            ? "bg-nexus-surface text-nexus-text font-medium ring-1 ring-inset ring-nexus-border/80 before:content-[''] before:absolute before:left-0 before:top-1.5 before:bottom-1.5 before:w-[2.5px] before:rounded-r-full before:bg-nexus-primary"
                            : "text-nexus-muted hover:bg-nexus-hover/70 hover:text-nexus-text"
                        }
                      `}
                    >
                      <NexusAvatar
                        src={dc.recipient.avatar_url ? getImageUrl(dc.recipient.avatar_url) : undefined}
                        name={dc.recipient.display_name || dc.recipient.username}
                        size="xs"
                        online={activeOnlineSet.has(dc.recipient.id)}
                      />

                      <span className={`truncate flex-1 ${hasUnread ? "font-semibold text-nexus-text" : ""}`}>
                        {dc.recipient.display_name}
                      </span>

                      {hasUnread && (
                        <span className="min-w-[18px] h-[18px] px-1 rounded-full bg-nexus-primary text-white text-[11px] font-semibold tabular-nums flex items-center justify-center shrink-0">
                          {dc.unread_count}
                        </span>
                      )}

                      {onDeleteDirectChat && (
                        <IconButton
                          label={`Close chat with ${dc.recipient.display_name}`}
                          size="sm"
                          onClick={(e) => {
                            e.stopPropagation()
                            onDeleteDirectChat(dc.chat_id)
                          }}
                          onKeyDown={(e) => e.stopPropagation()}
                          className="h-6 w-6 opacity-0 group-hover/dm:opacity-100 focus-visible:opacity-100 hover:text-nexus-danger"
                        >
                          <X className="w-3.5 h-3.5" />
                        </IconButton>
                      )}
                    </div>
                  )
                })
              )}
            </div>
          )}
        </div>
      </div>

      {/* Footer */}
      <div className="shrink-0 p-2 border-t border-nexus-border flex items-center gap-1">
        <button
          type="button"
          onClick={() => navigate("/profile")}
          aria-label="Open profile"
          className="flex-1 min-w-0 flex items-center gap-2 px-1.5 py-1 rounded-md hover:bg-nexus-hover transition-colors text-left"
        >
          <NexusAvatar
            src={profileImage ? getImageUrl(profileImage) : undefined}
            name={username || userEmail || "User"}
            size="sm"
          />
          <div className="min-w-0 flex-1">
            <p className="text-[13px] font-medium text-nexus-text truncate leading-tight">
              {username || userEmail || "User"}
            </p>
            {userEmail && username && (
              <p className="text-[11px] text-nexus-muted truncate leading-tight">{userEmail}</p>
            )}
          </div>
        </button>

        <IconButton
          size="sm"
          label={`Switch to ${resolvedTheme === "dark" ? "light" : "dark"} mode`}
          onClick={toggleTheme}
        >
          {resolvedTheme === "dark" ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
        </IconButton>

        <IconButton size="sm" label="Open settings" onClick={() => navigate("/settings")}>
          <Settings className="w-4 h-4" />
        </IconButton>

        <IconButton
          size="sm"
          label="Sign out of account"
          onClick={() => {
            logout()
            navigate("/login")
          }}
          className="hover:text-nexus-danger"
        >
          <LogOut className="w-4 h-4" />
        </IconButton>
      </div>

      {/* Create / Join Modal */}
      <Modal
        isOpen={!!modalType}
        onClose={() => setModalType(null)}
        size="sm"
        title={
          modalType === "group"
            ? "Create Workspace"
            : modalType === "chat"
            ? "Create Channel"
            : modalType === "join"
            ? "Join Workspace"
            : ""
        }
        footer={
          <>
            <NexusButton variant="secondary" onClick={() => setModalType(null)}>
              Cancel
            </NexusButton>
            <NexusButton
              variant="primary"
              disabled={!inputValue.trim()}
              onClick={handleModalSubmit}
            >
              {modalType === "join" ? "Join" : "Create"}
            </NexusButton>
          </>
        }
      >
        <div className="space-y-3">
          {modalType === "join" && (
            <p className="text-[13px] text-nexus-muted">
              Enter the invite code shared by a workspace admin (e.g. NX7K-Q2R9).
            </p>
          )}
          <NexusInput
            autoFocus
            type="text"
            aria-label={
              modalType === "group"
                ? "Group Name"
                : modalType === "chat"
                ? "Chat Title"
                : "Invite Code"
            }
            placeholder={
              modalType === "group"
                ? "Workspace name..."
                : modalType === "chat"
                ? "Channel name..."
                : "Invite code (e.g. NX7K-Q2R9)"
            }
            value={inputValue}
            onChange={(e) => setInputValue(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault()
                handleModalSubmit()
              }
            }}
          />
        </div>
      </Modal>
    </div>
  )
}
