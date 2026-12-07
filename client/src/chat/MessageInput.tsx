import { useState, useCallback, useRef, useEffect } from "react"
import { Bot, SendHorizontal, X, Paperclip, Loader2 } from "lucide-react"
import { socket } from "../socket"
import SlashCommandMenu, { getFilteredCommands, type SlashCommand } from "./SlashCommandMenu"
import { uploadFile } from "../api/files"
import IconButton from "../components/ui/IconButton"
import type { Message } from "../types"

type Props = {
  onSend: (text: string, triggerAi?: boolean) => void
  disabled?: boolean
  replyingTo?: Message | null
  onCancelReply?: () => void
  chatId?: string
  groupId?: string
  placeholder?: string
}

function formatBytes(bytes: number, decimals = 1) {
  if (bytes === 0) return "0 B"
  const k = 1024
  const dm = decimals < 0 ? 0 : decimals
  const sizes = ["B", "KB", "MB", "GB"]
  const i = Math.floor(Math.log(bytes) / Math.log(k))
  return parseFloat((bytes / Math.pow(k, i)).toFixed(dm)) + " " + sizes[i]
}

const MAX_ATTACHMENT_SIZE = 50 * 1024 * 1024 // 50MB

export default function MessageInput({
  onSend,
  disabled,
  replyingTo,
  onCancelReply,
  chatId,
  groupId,
  placeholder = "Write a message…",
}: Props) {
  const [text, setText] = useState("")
  const [slashIndex, setSlashIndex] = useState(0)
  const [helpVisible, setHelpVisible] = useState(false)
  const [uploading, setUploading] = useState(false)
  const [uploadProgress, setUploadProgress] = useState(0)
  const [attachment, setAttachment] = useState<{
    name: string
    url: string
    contentType: string
    size: number
  } | null>(null)
  const [uploadError, setUploadError] = useState<string | null>(null)

  const textareaRef = useRef<HTMLTextAreaElement>(null)
  const fileInputRef = useRef<HTMLInputElement>(null)
  const typingTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const isTypingActiveRef = useRef(false)

  // Cleanup typing indicator when switching chats or unmounting
  useEffect(() => {
    return () => {
      if (typingTimeoutRef.current) {
        clearTimeout(typingTimeoutRef.current)
        typingTimeoutRef.current = null
      }
      if (isTypingActiveRef.current && chatId) {
        isTypingActiveRef.current = false
        socket.emit("typing_stop", { chatId, groupId })
      }
    }
  }, [chatId, groupId])

  const handleTextChange = (e: React.ChangeEvent<HTMLTextAreaElement>) => {
    const nextVal = e.target.value
    setText(nextVal)

    if (!chatId) return

    if (nextVal.trim().length > 0) {
      if (!isTypingActiveRef.current) {
        isTypingActiveRef.current = true
        socket.emit("typing_start", { chatId, groupId })
      }

      if (typingTimeoutRef.current) {
        clearTimeout(typingTimeoutRef.current)
      }

      typingTimeoutRef.current = setTimeout(() => {
        if (isTypingActiveRef.current) {
          isTypingActiveRef.current = false
          socket.emit("typing_stop", { chatId, groupId })
        }
        typingTimeoutRef.current = null
      }, 1500)
    } else {
      if (typingTimeoutRef.current) {
        clearTimeout(typingTimeoutRef.current)
        typingTimeoutRef.current = null
      }
      if (isTypingActiveRef.current) {
        isTypingActiveRef.current = false
        socket.emit("typing_stop", { chatId, groupId })
      }
    }
  }

  // Derived slash command state
  const isSlashCommand = text.startsWith("/") && text.indexOf(" ") === -1
  const slashFilter = isSlashCommand ? text.slice(1) : ""
  const slashActive = isSlashCommand

  // Auto-resize textarea
  useEffect(() => {
    const el = textareaRef.current
    if (el) {
      el.style.height = "auto"
      el.style.height = Math.min(el.scrollHeight, 120) + "px"
    }
  }, [text])

  // Focus when replying
  useEffect(() => {
    if (replyingTo) textareaRef.current?.focus()
  }, [replyingTo])

  const handleFileSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (!file) return

    if (file.size > MAX_ATTACHMENT_SIZE) {
      setUploadError("File exceeds 50MB maximum allowed limit")
      e.target.value = ""
      return
    }

    setUploading(true)
    setUploadProgress(0)
    setUploadError(null)

    try {
      const res = await uploadFile({
        file,
        purpose: "attachment",
        chatId: chatId || undefined,
        onProgress: (pct) => setUploadProgress(pct),
      })

      const finalUrl = res.download_url || res.url
      if (!finalUrl) throw new Error("Upload did not return a valid download URL")

      setAttachment({
        name: res.file_name || file.name,
        url: finalUrl,
        contentType: res.content_type || file.type || "application/octet-stream",
        size: res.size_bytes || file.size,
      })
    } catch (err: unknown) {
      console.error("Attachment upload failed", err)
      setUploadError(err instanceof Error ? err.message : "Failed to upload file")
    } finally {
      setUploading(false)
      e.target.value = ""
    }
  }

  const handleSend = useCallback(
    (triggerAi: boolean) => {
      const trimmedText = text.trim()
      if (!trimmedText && !attachment) return
      if (triggerAi && disabled) return

      let messagePayload = trimmedText
      if (attachment) {
        const isImage =
          attachment.contentType.startsWith("image/") ||
          /\.(jpg|jpeg|png|gif|webp|bmp)$/i.test(attachment.name)
        const markdown = isImage
          ? `![${attachment.name}](${attachment.url})`
          : `[${attachment.name}](${attachment.url})`

        messagePayload = trimmedText ? `${trimmedText}\n\n${markdown}` : markdown
      }

      onSend(messagePayload, triggerAi)
      if (typingTimeoutRef.current) {
        clearTimeout(typingTimeoutRef.current)
        typingTimeoutRef.current = null
      }
      if (isTypingActiveRef.current && chatId) {
        isTypingActiveRef.current = false
        socket.emit("typing_stop", { chatId, groupId })
      }
      setText("")
      setAttachment(null)
      setUploadError(null)
      setHelpVisible(false)
      if (textareaRef.current) {
        textareaRef.current.style.height = "auto"
      }
    },
    [text, attachment, disabled, onSend, chatId, groupId]
  )

  const handleSlashSelect = useCallback(
    (command: SlashCommand) => {
      if (command.action === "local") {
        setHelpVisible(true)
        setText("")
        return
      }

      if (command.template) {
        if (command.template.includes("{input}")) {
          setText((command.command.startsWith("/") ? command.command : "/" + command.command) + " ")
          textareaRef.current?.focus()
        } else {
          onSend(command.template, true)
          setText("")
        }
      }
    },
    [onSend]
  )

  const handleKeyDown = useCallback(
    (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
      if (slashActive) {
        const filtered = getFilteredCommands(slashFilter)
        if (e.key === "ArrowDown") {
          e.preventDefault()
          setSlashIndex((prev) => Math.min(prev + 1, filtered.length - 1))
          return
        }
        if (e.key === "ArrowUp") {
          e.preventDefault()
          setSlashIndex((prev) => Math.max(prev - 1, 0))
          return
        }
        if (e.key === "Enter" || e.key === "Tab") {
          e.preventDefault()
          if (filtered[slashIndex]) {
            handleSlashSelect(filtered[slashIndex])
          }
          return
        }
        if (e.key === "Escape") {
          e.preventDefault()
          setText("")
          return
        }
      }

      if (e.key === "Enter" && !e.shiftKey) {
        e.preventDefault()
        if (text.startsWith("/")) {
          const parts = text.split(" ")
          const rawCmd = parts[0].toLowerCase()
          const cmdWithSlash = rawCmd.startsWith("/") ? rawCmd : "/" + rawCmd
          const cmdWithoutSlash = rawCmd.startsWith("/") ? rawCmd.slice(1) : rawCmd
          const userInput = parts.slice(1).join(" ").trim()
          const allCommands = getFilteredCommands("")
          const matched = allCommands.find(
            (c) => c.command.toLowerCase() === cmdWithSlash || c.command.toLowerCase() === cmdWithoutSlash
          )

          if (matched && matched.action === "ai" && matched.template && userInput) {
            const prompt = matched.template.replace("{input}", userInput)
            onSend(prompt, true)
            setText("")
            if (textareaRef.current) textareaRef.current.style.height = "auto"
            return
          }
        }
        handleSend(false)
      }
    },
    [slashActive, slashFilter, slashIndex, handleSlashSelect, text, handleSend, onSend]
  )

  const canSend = Boolean((text.trim() || attachment) && !uploading)
  const canAskAi = Boolean(!disabled && (text.trim() || attachment))

  return (
    <div className="shrink-0 mx-5 mb-4 relative z-20">
      {/* Slash command menu */}
      <SlashCommandMenu
        filter={slashFilter}
        activeIndex={slashIndex}
        onSelect={handleSlashSelect}
        onClose={() => setText("")}
        visible={slashActive}
      />

      {/* Help card */}
      {helpVisible && (
        <div className="mb-2 rounded-lg border border-nexus-border bg-nexus-card p-3 shadow-popover">
          <div className="flex items-center justify-between mb-2">
            <h4 className="nx-section-label">Available commands</h4>
            <IconButton label="Close help" size="sm" onClick={() => setHelpVisible(false)}>
              <X className="w-3.5 h-3.5" />
            </IconButton>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
            {getFilteredCommands("")
              .filter((c) => c.action === "ai")
              .map((cmd) => (
                <div
                  key={cmd.command}
                  className="flex items-center gap-2 px-2.5 py-1.5 rounded-md bg-nexus-surface"
                >
                  <span className="text-nexus-muted shrink-0">{cmd.icon}</span>
                  <div className="min-w-0 truncate">
                    <span className="text-xs font-mono font-medium text-nexus-text">
                      {cmd.command.startsWith("/") ? cmd.command : "/" + cmd.command}
                    </span>
                    <span className="text-xs text-nexus-muted ml-1.5">{cmd.description}</span>
                  </div>
                </div>
              ))}
          </div>
        </div>
      )}

      {/* Composer */}
      <div className="rounded-lg border border-nexus-border bg-nexus-input focus-within:border-nexus-muted/60 shadow-sm transition-colors">
        {/* Reply preview */}
        {replyingTo && (
          <div className="flex items-center justify-between gap-2 px-3 h-8 border-b border-nexus-border text-xs">
            <div className="min-w-0 flex-1 truncate text-nexus-muted">
              Replying to{" "}
              <strong className="font-semibold text-nexus-text">
                {replyingTo.sender_name || replyingTo.sender}
              </strong>
              <span className="mx-1.5 text-nexus-border">·</span>
              <span>{replyingTo.content}</span>
            </div>
            <IconButton label="Cancel reply" size="sm" onClick={onCancelReply} className="h-6 w-6">
              <X className="w-3.5 h-3.5" />
            </IconButton>
          </div>
        )}

        {/* Upload error banner */}
        {uploadError && (
          <div className="flex items-center justify-between gap-2 px-3 py-1.5 border-b border-nexus-border bg-nexus-danger/5 text-xs text-nexus-danger">
            <span>{uploadError}</span>
            <IconButton
              label="Dismiss upload error"
              size="sm"
              onClick={() => setUploadError(null)}
              className="h-6 w-6 text-nexus-danger hover:text-nexus-danger"
            >
              <X className="w-3.5 h-3.5" />
            </IconButton>
          </div>
        )}

        {/* Uploading progress */}
        {uploading && (
          <div className="flex items-center gap-2 px-3 py-2 border-b border-nexus-border text-xs">
            <Loader2 className="w-3.5 h-3.5 animate-spin text-nexus-muted" />
            <span className="text-nexus-muted">Uploading attachment…</span>
            <span className="font-medium text-nexus-text tabular-nums ml-auto">{uploadProgress}%</span>
          </div>
        )}

        {/* Attachment chip */}
        {attachment && !uploading && (
          <div className="flex items-center justify-between gap-2 px-3 py-2 border-b border-nexus-border">
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="w-7 h-7 rounded-md bg-nexus-surface text-nexus-muted flex items-center justify-center shrink-0 overflow-hidden border border-nexus-border">
                {attachment.contentType.startsWith("image/") ? (
                  <img src={attachment.url} alt={attachment.name} className="w-full h-full object-cover" />
                ) : (
                  <Paperclip className="w-3.5 h-3.5" />
                )}
              </div>
              <div className="min-w-0">
                <p className="text-xs font-medium text-nexus-text truncate max-w-[200px] sm:max-w-[320px]">
                  {attachment.name}
                </p>
                <p className="text-[11px] text-nexus-muted tabular-nums">
                  {formatBytes(attachment.size)} · Ready to send
                </p>
              </div>
            </div>
            <IconButton
              label="Remove attachment"
              size="sm"
              onClick={() => setAttachment(null)}
              className="h-6 w-6"
            >
              <X className="w-3.5 h-3.5" />
            </IconButton>
          </div>
        )}

        {/* Textarea */}
        <textarea
          ref={textareaRef}
          value={text}
          rows={1}
          aria-label="Type a message"
          onChange={handleTextChange}
          onKeyDown={handleKeyDown}
          placeholder={placeholder}
          className="w-full px-3 pt-2.5 pb-1 text-sm bg-transparent text-nexus-text placeholder:text-nexus-muted/70 resize-none focus:outline-none leading-[22px]"
        />

        {/* Bottom toolbar */}
        <div className="h-10 px-1.5 flex items-center gap-1">
          <input
            ref={fileInputRef}
            type="file"
            className="hidden"
            accept="image/*,.pdf,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.txt,.zip,.tar,.gz,audio/*,video/*"
            onChange={handleFileSelect}
            disabled={disabled || uploading}
          />
          <IconButton
            label="Attach file"
            size="sm"
            onClick={() => fileInputRef.current?.click()}
            disabled={disabled || uploading}
          >
            {uploading ? (
              <Loader2 className="w-4 h-4 animate-spin text-nexus-muted" />
            ) : (
              <Paperclip className="w-4 h-4" />
            )}
          </IconButton>

          <button
            type="button"
            onClick={() => handleSend(true)}
            disabled={!canAskAi}
            aria-label="Ask AI assistant"
            aria-pressed={canAskAi}
            title="Ask AI"
            className={`inline-flex items-center gap-1.5 h-7 px-2 rounded-md text-xs font-medium transition-colors disabled:opacity-40 disabled:cursor-not-allowed ${
              canAskAi
                ? "bg-nexus-primary/10 text-nexus-accent hover:bg-nexus-primary/15"
                : "text-nexus-muted hover:text-nexus-text hover:bg-nexus-hover"
            }`}
          >
            <Bot className="w-3.5 h-3.5" />
            <span>Ask AI</span>
          </button>

          <div className="ml-auto flex items-center gap-2.5">
            <span className="hidden md:inline text-[11px] text-nexus-muted">
              Enter to send · Shift+Enter for new line
            </span>
            <button
              type="button"
              onClick={() => handleSend(false)}
              disabled={!canSend}
              aria-label="Send message"
              className={`h-7 w-7 rounded-md flex items-center justify-center transition-colors ${
                canSend
                  ? "bg-nexus-primary text-white hover:bg-nexus-primary-light"
                  : "bg-nexus-surface text-nexus-muted cursor-not-allowed"
              }`}
            >
              <SendHorizontal className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}
