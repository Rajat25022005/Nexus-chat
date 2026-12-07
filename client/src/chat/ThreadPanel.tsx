import { memo, useState, useRef, useEffect, useCallback } from "react"
import { X, SendHorizontal } from "lucide-react"
import { getImageUrl } from "../api/config"
import IconButton from "../components/ui/IconButton"
import NexusAvatar from "../components/ui/NexusAvatar"
import type { Message } from "../types"

export type ThreadPanelProps = {
  parentMessage: Message
  threadMessages: Message[]
  currentUserEmail: string
  currentUserImage?: string | null
  onSendReply: (content: string) => void
  onClose: () => void
  isLoading?: boolean
}

function formatTime(isoString?: string) {
  if (!isoString) return ""
  const date = new Date(isoString)
  if (Number.isNaN(date.getTime())) return ""
  return date.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })
}

export const ThreadPanel = memo(
  ({
    parentMessage,
    threadMessages,
    currentUserEmail,
    currentUserImage,
    onSendReply,
    onClose,
    isLoading = false,
  }: ThreadPanelProps) => {
    const [replyText, setReplyText] = useState("")
    const scrollRef = useRef<HTMLDivElement>(null)
    const textareaRef = useRef<HTMLTextAreaElement>(null)

    const scrollToBottom = useCallback(() => {
      if (scrollRef.current) {
        scrollRef.current.scrollTop = scrollRef.current.scrollHeight
      }
    }, [])

    useEffect(() => {
      scrollToBottom()
    }, [threadMessages, isLoading, scrollToBottom])

    const handleSend = useCallback(() => {
      if (!replyText.trim()) return
      onSendReply(replyText.trim())
      setReplyText("")
      if (textareaRef.current) {
        textareaRef.current.style.height = "auto"
      }
    }, [replyText, onSendReply])

    const handleKeyDown = useCallback(
      (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
        if (e.key === "Enter" && !e.shiftKey) {
          e.preventDefault()
          handleSend()
        }
      },
      [handleSend]
    )

    const handleInput = useCallback((e: React.ChangeEvent<HTMLTextAreaElement>) => {
      setReplyText(e.target.value)
      e.target.style.height = "auto"
      e.target.style.height = `${Math.min(e.target.scrollHeight, 80)}px`
    }, [])

    const isParentMe = parentMessage.sender === currentUserEmail
    const parentSenderName = isParentMe
      ? parentMessage.sender_name || "You"
      : parentMessage.sender_name || parentMessage.sender || "User"
    const parentAvatarSrc = parentMessage.sender_image || (isParentMe ? currentUserImage : undefined)

    return (
      <div className="flex flex-col h-full w-full md:w-80 bg-nexus-sidebar">
        {/* Header */}
        <div className="flex items-center justify-between h-12 px-4 border-b border-nexus-border shrink-0">
          <h2 className="text-[15px] font-semibold text-nexus-text">Thread</h2>
          <IconButton label="Close thread panel" size="sm" onClick={onClose}>
            <X className="w-4 h-4" />
          </IconButton>
        </div>

        {/* Parent Message */}
        <div className="px-4 py-3 border-b border-nexus-border shrink-0 flex gap-2.5">
          <NexusAvatar
            src={parentAvatarSrc ? getImageUrl(parentAvatarSrc) : undefined}
            name={parentSenderName}
            size="sm"
          />
          <div className="min-w-0 flex-1">
            <div className="flex items-baseline gap-2">
              <span className="text-[13px] font-semibold text-nexus-text truncate">
                {parentSenderName}
              </span>
              <span className="text-xs text-nexus-muted tabular-nums shrink-0">
                {formatTime(parentMessage.created_at)}
              </span>
            </div>
            <p className="text-[13px] text-nexus-text mt-0.5 leading-relaxed line-clamp-4 break-words">
              {parentMessage.content}
            </p>
          </div>
        </div>

        {/* Thread Messages */}
        <div
          ref={scrollRef}
          role="log"
          aria-label="Thread messages"
          className="flex-1 overflow-y-auto scrollbar-thin py-2"
        >
          <div className="flex items-center gap-2 px-4 py-2">
            <span className="text-xs font-medium text-nexus-muted tabular-nums shrink-0">
              {threadMessages.length} {threadMessages.length === 1 ? "reply" : "replies"}
            </span>
            <div className="h-px bg-nexus-border flex-1" />
          </div>

          {isLoading ? (
            <div className="space-y-3 px-4 py-2">
              {[1, 2, 3].map((i) => (
                <div key={i} className="flex gap-2.5 animate-pulse">
                  <div className="w-7 h-7 rounded-full bg-nexus-surface shrink-0" />
                  <div className="space-y-2 flex-1">
                    <div className="h-3.5 bg-nexus-surface rounded-md w-1/3" />
                    <div className="h-3.5 bg-nexus-surface rounded-md w-5/6" />
                  </div>
                </div>
              ))}
            </div>
          ) : threadMessages.length === 0 ? (
            <div className="flex items-center justify-center py-12 px-4">
              <p className="text-[13px] text-nexus-muted text-center">
                No replies yet. Start the conversation.
              </p>
            </div>
          ) : (
            <div className="space-y-0.5">
              {threadMessages.map((msg) => {
                const isMe = msg.sender === currentUserEmail
                const displayName = isMe ? msg.sender_name || "You" : msg.sender_name || msg.sender || "User"
                const avatarSrc = msg.sender_image || (isMe ? currentUserImage : undefined)

                return (
                  <div key={msg.id} className="flex gap-2.5 px-4 py-1.5 hover:bg-nexus-hover/40">
                    <NexusAvatar
                      src={avatarSrc ? getImageUrl(avatarSrc) : undefined}
                      name={displayName}
                      size="sm"
                    />
                    <div className="flex-1 min-w-0">
                      <div className="flex items-baseline gap-2">
                        <span className="text-[13px] font-semibold text-nexus-text truncate">
                          {displayName}
                        </span>
                        <span className="text-xs text-nexus-muted tabular-nums shrink-0">
                          {formatTime(msg.created_at)}
                        </span>
                      </div>
                      <div className="text-[13px] text-nexus-text break-words leading-relaxed mt-0.5">
                        {msg.content}
                      </div>
                    </div>
                  </div>
                )
              })}
            </div>
          )}
        </div>

        {/* Reply Input */}
        <div className="shrink-0 border-t border-nexus-border p-3 bg-nexus-sidebar">
          <div className="flex items-end gap-2 rounded-lg border border-nexus-border bg-nexus-input p-2 focus-within:border-nexus-muted/60 transition-colors">
            <textarea
              ref={textareaRef}
              value={replyText}
              onChange={handleInput}
              onKeyDown={handleKeyDown}
              placeholder="Reply in thread…"
              aria-label="Reply in thread"
              className="flex-1 max-h-[80px] bg-transparent text-[13px] text-nexus-text placeholder:text-nexus-muted/70 resize-none focus:outline-none scrollbar-thin py-1"
              rows={1}
            />
            <button
              type="button"
              aria-label="Send thread reply"
              onClick={handleSend}
              disabled={!replyText.trim()}
              className={`h-7 w-7 flex items-center justify-center rounded-md transition-colors shrink-0 ${
                replyText.trim()
                  ? "bg-nexus-primary text-white hover:bg-nexus-primary-light"
                  : "bg-nexus-surface text-nexus-muted cursor-not-allowed"
              }`}
            >
              <SendHorizontal className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      </div>
    )
  }
)

ThreadPanel.displayName = "ThreadPanel"

export default ThreadPanel
