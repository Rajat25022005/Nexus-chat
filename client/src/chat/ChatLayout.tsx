import { useState, useCallback, useEffect } from "react"
import { X } from "lucide-react"
import Sidebar from "./Sidebar"
import ChatHeader from "./ChatHeader"
import MessageList from "./MessageList"
import MessageInput from "./MessageInput"
import ThreadPanel from "./ThreadPanel"
import { useWorkspace } from "../context/WorkspaceContext"
import { useCommandPaletteStore } from "../stores/commandPaletteStore"
import { ErrorBoundary } from "../components/ErrorBoundary"
import GroupDetailsModal from "../components/GroupDetailsModal"
import UserSearchModal from "../components/UserSearchModal"
import IconButton from "../components/ui/IconButton"
import NexusAvatar from "../components/ui/NexusAvatar"
import type { Message } from "../types"

export default function ChatLayout() {
  const [isSidebarOpen, setIsSidebarOpen] = useState(() =>
    typeof window !== "undefined" ? window.innerWidth > 768 : true
  )
  const [isInfoOpen, setIsInfoOpen] = useState(false)
  const [showGroupDetails, setShowGroupDetails] = useState(false)
  const [replyingTo, setReplyingTo] = useState<Message | null>(null)
  const [isUserSearchOpen, setIsUserSearchOpen] = useState(false)
  const [activeThread, setActiveThread] = useState<Message | null>(null)

  useEffect(() => {
    const handleResize = () => {
      if (window.innerWidth < 768) {
        setIsSidebarOpen(false)
        setIsInfoOpen(false)
      }
    }
    window.addEventListener("resize", handleResize)
    return () => window.removeEventListener("resize", handleResize)
  }, [])

  // Lock body scroll when mobile thread drawer is open
  useEffect(() => {
    if (activeThread && window.innerWidth < 768) {
      const original = document.body.style.overflow
      document.body.style.overflow = "hidden"
      return () => {
        document.body.style.overflow = original
      }
    }
  }, [activeThread])

  const handleMobileAction = useCallback(() => {
    if (window.innerWidth < 768) {
      setIsSidebarOpen(false)
    }
  }, [])

  const {
    groups,
    directChats,
    activeChat,
    activeGroup,
    activeGroupId,
    activeChatId,
    setActiveGroupId,
    setActiveChatId,
    createOrOpenDirectChat,
    selectDirectChat,
    deleteDirectChat,
    isTyping,
    isLoading,
    streamingMessageId,
    sendMessage,
    createGroup,
    createChat,
    joinGroup,
    userEmail,
    deleteGroup,
    deleteChat,
    leaveGroup,
    removeMember,
    profileImage,
    deleteMessage,
    editMessage,
    reactToMessage,
    sendThreadReply,
    loadThreadMessages,
    typingUser,
    onlineUserIds,
  } = useWorkspace()

  const [isThreadLoading, setIsThreadLoading] = useState(false)

  const handleReply = useCallback((message: Message) => {
    setReplyingTo(message)
  }, [])

  const cancelReply = useCallback(() => {
    setReplyingTo(null)
  }, [])

  const handleSend = useCallback(
    (text: string, triggerAi?: boolean) => {
      sendMessage(
        text,
        triggerAi ?? false,
        replyingTo
          ? {
              id: replyingTo.id,
              sender: replyingTo.sender_name || replyingTo.sender || "",
              content: replyingTo.content,
            }
          : undefined
      )
      setReplyingTo(null)
    },
    [sendMessage, replyingTo]
  )

  const handleReact = useCallback(
    (messageId: string, emoji: string) => {
      reactToMessage(messageId, emoji)
    },
    [reactToMessage]
  )

  const handleA2uiAction = useCallback(
    (actionName: string, context?: Record<string, unknown>, userMessage?: string) => {
      const hasContext = Boolean(context && Object.keys(context).length > 0)
      const base = userMessage?.trim()
        ? `@ai ${userMessage.trim()}`
        : `@ai [UI Action: ${actionName}]`
      const text = hasContext ? `${base} ${JSON.stringify(context)}` : base
      sendMessage(text, true)
    },
    [sendMessage]
  )

  const handleOpenThread = useCallback(
    (message: Message) => {
      setActiveThread(message)
      setIsInfoOpen(false) // threads replace info panel
      setIsThreadLoading(true)
      loadThreadMessages(message.id).finally(() => {
        setIsThreadLoading(false)
      })
    },
    [loadThreadMessages]
  )

  const handleCloseThread = useCallback(() => {
    setActiveThread(null)
  }, [])

  const handleThreadReply = useCallback(
    (content: string) => {
      if (activeThread) {
        sendThreadReply(activeThread.id, content)
      }
    },
    [activeThread, sendThreadReply]
  )

  // Keep activeThread in sync with message updates (reactions, thread_messages, etc.)
  const activeThreadMessage = activeThread
    ? activeChat.messages.find((m) => m.id === activeThread.id) || activeThread
    : null

  const toggleSidebar = useCallback(() => setIsSidebarOpen((p) => !p), [])
  const toggleInfo = useCallback(() => {
    setIsInfoOpen((p) => !p)
    if (!isInfoOpen) setActiveThread(null) // close thread when opening info
  }, [isInfoOpen])
  const openDetails = useCallback(() => setShowGroupDetails(true), [])
  const closeDetails = useCallback(() => setShowGroupDetails(false), [])
  const openCommandPalette = useCommandPaletteStore((s) => s.open)

  const isDM = directChats.some((dc) => dc.chat_id === activeChatId)
  const composerPlaceholder = activeChat.title
    ? isDM
      ? `Message ${activeChat.title}`
      : `Message #${activeChat.title}`
    : "Write a message…"

  return (
    <ErrorBoundary>
      <div className="flex h-[100dvh] w-full overflow-hidden bg-nexus-bg text-nexus-text relative isolate">
        {/* Mobile sidebar overlay */}
        {isSidebarOpen && (
          <div
            className="fixed inset-0 z-20 bg-black/50 md:hidden transition-opacity duration-150"
            onClick={toggleSidebar}
          />
        )}

        {/* Mobile info overlay */}
        {isInfoOpen && (
          <div
            className="fixed inset-0 z-20 bg-black/50 md:hidden transition-opacity duration-150"
            onClick={toggleInfo}
          />
        )}

        {/* Sidebar */}
        <div
          className={`
            fixed inset-y-0 left-0 z-30 transform transition-transform duration-150 ease-out
            md:relative md:translate-x-0
            ${isSidebarOpen ? "translate-x-0" : "-translate-x-full"}
          `}
        >
          <Sidebar
            groups={groups}
            directChats={directChats}
            activeGroupId={activeGroupId}
            activeChatId={activeChatId}
            onlineUserIds={onlineUserIds}
            onSelectGroup={(id) => {
              setActiveGroupId(id)
              handleMobileAction()
            }}
            onSelectChat={(id) => {
              setActiveChatId(id)
              handleMobileAction()
            }}
            onSelectDirectChat={(id) => {
              selectDirectChat(id)
              handleMobileAction()
            }}
            onOpenUserSearch={() => setIsUserSearchOpen(true)}
            onNewGroup={(name) => {
              createGroup(name)
              handleMobileAction()
            }}
            onNewChat={(title) => {
              createChat(title)
              handleMobileAction()
            }}
            onJoinGroup={(id) => {
              joinGroup(id)
              handleMobileAction()
            }}
            onDeleteGroup={deleteGroup}
            onDeleteChat={deleteChat}
            onDeleteDirectChat={deleteDirectChat}
            userEmail={userEmail}
          />
        </div>

        {/* Main chat area */}
        <main id="main-content" className="flex flex-1 flex-col min-w-0 relative z-10">
          <ChatHeader
            title={activeChat.title}
            groupName={isDM ? "Direct Message" : activeGroup?.name || ""}
            typingUser={typingUser}
            onToggleSidebar={toggleSidebar}
            onToggleInfo={toggleInfo}
            onOpenDetails={openDetails}
            onOpenCommandPalette={openCommandPalette}
          />

          {isLoading ? (
            <div className="flex-1 flex items-center justify-center" role="status" aria-live="polite">
              <div className="flex flex-col items-center gap-2.5">
                <div className="h-6 w-6 animate-spin rounded-full border-2 border-nexus-primary border-t-transparent" />
                <p className="text-nexus-muted text-[13px]">Loading messages...</p>
              </div>
            </div>
          ) : (
            <MessageList
              messages={activeChat.messages}
              isTyping={isTyping}
              typingUser={typingUser}
              streamingMessageId={streamingMessageId}
              userEmail={userEmail}
              userImage={profileImage}
              onReply={handleReply}
              onDelete={deleteMessage}
              onEdit={editMessage}
              onReact={handleReact}
              onOpenThread={handleOpenThread}
              onA2uiAction={handleA2uiAction}
            />
          )}

          <MessageInput
            onSend={handleSend}
            disabled={isTyping}
            replyingTo={replyingTo}
            onCancelReply={cancelReply}
            chatId={activeChat.id}
            groupId={activeGroupId || undefined}
            placeholder={composerPlaceholder}
          />
        </main>

        {/* Right panel: Thread or Info */}
        <aside
          aria-label={activeThreadMessage ? "Thread conversation" : "Conversation details"}
          className={`
            hidden md:block border-l border-nexus-border bg-nexus-sidebar
            transition-[width,opacity] duration-150 overflow-hidden
            ${isInfoOpen || activeThreadMessage ? "w-80 opacity-100" : "w-0 opacity-0"}
          `}
        >
          {activeThreadMessage ? (
            <ThreadPanel
              parentMessage={activeThreadMessage}
              threadMessages={activeThreadMessage.thread_messages || []}
              currentUserEmail={userEmail}
              currentUserImage={profileImage}
              onSendReply={handleThreadReply}
              onClose={handleCloseThread}
              isLoading={isThreadLoading}
            />
          ) : isInfoOpen && activeGroup ? (
            <div className="w-80 h-full flex flex-col">
              <div className="h-12 px-4 border-b border-nexus-border flex items-center justify-between shrink-0">
                <h3 className="text-[15px] font-semibold text-nexus-text">Details</h3>
                <IconButton label="Close details panel" size="sm" onClick={toggleInfo}>
                  <X className="w-4 h-4" />
                </IconButton>
              </div>
              <div className="flex-1 overflow-y-auto p-4 scrollbar-thin">
                <div className="mb-5">
                  <p className="text-sm font-semibold text-nexus-text">{activeGroup.name}</p>
                  <p className="text-xs text-nexus-muted mt-0.5 tabular-nums">
                    {(activeGroup.members || []).length} member
                    {(activeGroup.members || []).length !== 1 ? "s" : ""}
                  </p>
                </div>
                <div className="space-y-1">
                  <p className="nx-section-label mb-2 tabular-nums">
                    Members · {(activeGroup.members || []).length}
                  </p>
                  {(activeGroup.members || []).map((m) => (
                    <div key={m} className="flex items-center gap-2.5 py-1.5">
                      <NexusAvatar name={m} size="sm" />
                      <span className="text-[13px] text-nexus-text truncate">{m}</span>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          ) : null}
        </aside>

        {/* Info Panel - mobile bottom sheet */}
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Conversation details"
          className={`
            md:hidden fixed bottom-0 left-0 right-0 z-40 bg-nexus-card
            rounded-t-lg border-t border-nexus-border shadow-modal
            transition-transform duration-150 max-h-[70vh] overflow-y-auto
            ${isInfoOpen ? "translate-y-0" : "translate-y-full"}
          `}
        >
          <div className="h-12 px-4 border-b border-nexus-border flex items-center justify-between sticky top-0 bg-nexus-card">
            <h3 className="text-[15px] font-semibold text-nexus-text">Details</h3>
            <IconButton label="Close details panel" size="sm" onClick={toggleInfo}>
              <X className="w-4 h-4" />
            </IconButton>
          </div>
          {activeGroup && (
            <div className="p-4">
              <div className="mb-4">
                <p className="text-sm font-semibold text-nexus-text">{activeGroup.name}</p>
                <p className="text-xs text-nexus-muted mt-0.5 tabular-nums">
                  {(activeGroup.members || []).length} member
                  {(activeGroup.members || []).length !== 1 ? "s" : ""}
                </p>
              </div>
              <div className="space-y-1">
                <p className="nx-section-label mb-2 tabular-nums">
                  Members · {(activeGroup.members || []).length}
                </p>
                {(activeGroup.members || []).map((m) => (
                  <div key={m} className="flex items-center gap-2.5 py-1.5">
                    <NexusAvatar name={m} size="sm" />
                    <span className="text-[13px] text-nexus-text truncate">{m}</span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>

        {/* Mobile Thread Panel overlay / drawer */}
        {activeThreadMessage && (
          <div
            onClick={handleCloseThread}
            className="md:hidden fixed inset-0 z-50 flex justify-end bg-black/50 animate-[fadeIn_0.15s_ease-out]"
          >
            <div
              onClick={(e) => e.stopPropagation()}
              className="w-full max-w-md h-full bg-nexus-sidebar shadow-modal flex flex-col animate-[slideInRight_0.15s_ease-out]"
            >
              <ThreadPanel
                parentMessage={activeThreadMessage}
                threadMessages={activeThreadMessage.thread_messages || []}
                currentUserEmail={userEmail}
                currentUserImage={profileImage}
                onSendReply={handleThreadReply}
                onClose={handleCloseThread}
                isLoading={isThreadLoading}
              />
            </div>
          </div>
        )}

        {/* Group Details Modal */}
        {activeGroup && (
          <GroupDetailsModal
            isOpen={showGroupDetails}
            onClose={closeDetails}
            group={activeGroup}
            currentUserEmail={userEmail}
            onLeave={leaveGroup}
            onRemoveMember={removeMember}
          />
        )}

        {/* User Search Modal (Direct Messages) */}
        <UserSearchModal
          isOpen={isUserSearchOpen}
          onClose={() => setIsUserSearchOpen(false)}
          onSelectUser={(user) => {
            createOrOpenDirectChat(user.id)
            handleMobileAction()
          }}
        />
      </div>
    </ErrorBoundary>
  )
}
