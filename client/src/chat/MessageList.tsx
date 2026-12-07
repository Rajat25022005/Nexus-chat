import { useEffect, useRef, memo } from "react"
import MessageBubble from "./MessageBubble"
import type { A2uiActionCallback } from "./A2uiMessageBlock"
import { MessageSquare } from "lucide-react"
import type { Message } from "../types"

type Props = {
  messages: Message[]
  isTyping: boolean
  typingUser?: { name: string; isAi: boolean } | null
  streamingMessageId: string | null
  userEmail: string
  userImage: string | null
  onReply: (message: Message) => void
  onDelete: (messageId: string, type: "everyone" | "me") => void
  onEdit: (messageId: string, content: string) => void
  onReact: (messageId: string, emoji: string) => void
  onOpenThread: (message: Message) => void
  onA2uiAction?: A2uiActionCallback
}

function getLocalDayKey(iso?: string): string {
  if (!iso) return ""
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ""
  return `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`
}

function formatDayLabel(iso?: string): string {
  if (!iso) return ""
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ""

  const now = new Date()
  const todayKey = `${now.getFullYear()}-${now.getMonth()}-${now.getDate()}`
  const yesterday = new Date(now)
  yesterday.setDate(now.getDate() - 1)
  const yesterdayKey = `${yesterday.getFullYear()}-${yesterday.getMonth()}-${yesterday.getDate()}`
  const msgKey = `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`

  if (msgKey === todayKey) return "Today"
  if (msgKey === yesterdayKey) return "Yesterday"
  return d.toLocaleDateString([], { weekday: "long", month: "short", day: "numeric" })
}

function isWithinFiveMinutes(a?: string, b?: string): boolean {
  if (!a || !b) return true
  const ta = new Date(a).getTime()
  const tb = new Date(b).getTime()
  if (Number.isNaN(ta) || Number.isNaN(tb)) return true
  return Math.abs(tb - ta) <= 5 * 60 * 1000
}

function buildMessageRows(messages: Message[]) {
  let lastDay = ""
  return messages.map((msg, idx) => {
    const dayKey = getLocalDayKey(msg.created_at)
    const showDayDivider = Boolean(dayKey && dayKey !== lastDay)
    if (dayKey) lastDay = dayKey

    const prev = idx > 0 ? messages[idx - 1] : null
    const isGrouped = Boolean(
      !showDayDivider &&
        prev &&
        !prev.is_deleted &&
        !msg.is_deleted &&
        prev.role === msg.role &&
        (prev.sender || "") === (msg.sender || "") &&
        isWithinFiveMinutes(prev.created_at, msg.created_at)
    )
    return { msg, showDayDivider, isGrouped }
  })
}

function MessageSkeleton() {
  return (
    <div className="flex gap-3 px-5 py-2">
      <div className="w-9 h-9 rounded-full bg-nexus-surface shrink-0 animate-pulse" />
      <div className="flex flex-col gap-2 flex-1 max-w-[55%]">
        <div className="h-3.5 w-28 bg-nexus-surface rounded-md animate-pulse" />
        <div className="h-4 w-full bg-nexus-surface rounded-md animate-pulse" />
      </div>
    </div>
  )
}

const MessageList = memo(function MessageList({
  messages,
  isTyping,
  typingUser,
  streamingMessageId,
  userEmail,
  userImage,
  onReply,
  onDelete,
  onEdit,
  onReact,
  onOpenThread,
  onA2uiAction,
}: Props) {
  const bottomRef = useRef<HTMLDivElement>(null)
  const scrollContainerRef = useRef<HTMLDivElement>(null)
  const prevMessagesCountRef = useRef(messages.length)

  useEffect(() => {
    const container = scrollContainerRef.current
    if (!container) return

    const isNearBottom =
      container.scrollHeight - container.scrollTop - container.clientHeight < 140

    const isNewMessage = messages.length > prevMessagesCountRef.current
    prevMessagesCountRef.current = messages.length

    if (isNearBottom || isNewMessage) {
      if (streamingMessageId) {
        bottomRef.current?.scrollIntoView({ behavior: "auto" })
      } else {
        bottomRef.current?.scrollIntoView({ behavior: "smooth" })
      }
    }
  }, [messages, isTyping, typingUser, streamingMessageId])

  const renderedItems = buildMessageRows(messages)

  return (
    <div
      ref={scrollContainerRef}
      role="log"
      aria-label="Conversation messages"
      aria-live="polite"
      className="flex-1 overflow-y-auto py-3 scrollbar-thin"
    >
      <div className="flex flex-col min-h-0">
        {messages.length === 0 && !isTyping && (
          <div className="flex-1 flex flex-col items-center justify-center gap-3 text-center py-20 px-4">
            <div className="w-10 h-10 rounded-lg bg-nexus-surface border border-nexus-border flex items-center justify-center">
              <MessageSquare className="w-5 h-5 text-nexus-muted" />
            </div>
            <div>
              <h3 className="text-[15px] font-semibold text-nexus-text">No messages yet</h3>
              <p className="text-[13px] text-nexus-muted mt-1 max-w-[280px]">
                Messages sent in this conversation will appear here.
              </p>
            </div>
          </div>
        )}

        {renderedItems.map(({ msg, showDayDivider, isGrouped }) => (
          <div key={msg.id}>
            {showDayDivider && (
              <div className="relative flex items-center justify-center my-3 px-5">
                <div className="h-px bg-nexus-border flex-1" />
                <span className="px-2.5 text-xs font-medium text-nexus-muted bg-nexus-bg">
                  {formatDayLabel(msg.created_at)}
                </span>
                <div className="h-px bg-nexus-border flex-1" />
              </div>
            )}
            <MessageBubble
              message={msg}
              currentUserId={userEmail}
              currentUserImage={userImage}
              isStreaming={msg.id === streamingMessageId}
              isGrouped={isGrouped}
              onReply={onReply}
              onDelete={onDelete}
              onEdit={onEdit}
              onReact={(emoji) => onReact(msg.id, emoji)}
              onOpenThread={() => onOpenThread(msg)}
              onA2uiAction={onA2uiAction}
            />
          </div>
        ))}

        {(isTyping || typingUser) && !streamingMessageId && (
          <div className="px-5 py-1 flex items-center gap-2 text-xs text-nexus-muted">
            <span className="inline-flex items-center gap-1" aria-hidden="true">
              <span
                className="w-1 h-1 bg-nexus-muted rounded-full animate-bounce"
                style={{ animationDelay: "0ms" }}
              />
              <span
                className="w-1 h-1 bg-nexus-muted rounded-full animate-bounce"
                style={{ animationDelay: "120ms" }}
              />
              <span
                className="w-1 h-1 bg-nexus-muted rounded-full animate-bounce"
                style={{ animationDelay: "240ms" }}
              />
            </span>
            <span>
              {typingUser?.isAi !== false
                ? "Nexus AI is responding…"
                : `${typingUser?.name || "Someone"} is typing…`}
            </span>
          </div>
        )}

        <div ref={bottomRef} className="h-1" />
      </div>
    </div>
  )
})

export { MessageSkeleton }
export default MessageList
