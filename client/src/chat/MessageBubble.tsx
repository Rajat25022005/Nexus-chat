import { memo, useState, useMemo, useCallback, useRef, useEffect } from "react"
import ReactMarkdown from "react-markdown"
import remarkGfm from "remark-gfm"
import { PrismLight as SyntaxHighlighter } from "react-syntax-highlighter"
import { vscDarkPlus, oneLight } from "react-syntax-highlighter/dist/esm/styles/prism"
import js from "react-syntax-highlighter/dist/esm/languages/prism/javascript"
import ts from "react-syntax-highlighter/dist/esm/languages/prism/typescript"
import py from "react-syntax-highlighter/dist/esm/languages/prism/python"
import bash from "react-syntax-highlighter/dist/esm/languages/prism/bash"
import json from "react-syntax-highlighter/dist/esm/languages/prism/json"
import sql from "react-syntax-highlighter/dist/esm/languages/prism/sql"
import css from "react-syntax-highlighter/dist/esm/languages/prism/css"
import markup from "react-syntax-highlighter/dist/esm/languages/prism/markup"
import tsx from "react-syntax-highlighter/dist/esm/languages/prism/tsx"
import jsx from "react-syntax-highlighter/dist/esm/languages/prism/jsx"
import { createPortal } from "react-dom"
import { getImageUrl } from "../api/config"
import { sanitizeUrl } from "../lib/fileSecurity"
import { downloadFile } from "../api/files"
import {
  Reply,
  Pencil,
  Trash2,
  X,
  MessageSquare,
  FileText,
  Download,
  Bot,
  SmilePlus,
  MoreHorizontal,
  Copy,
  Ban,
} from "lucide-react"
import { QuickReactionPicker, ReactionBar } from "./ReactionBar"
import IconButton from "../components/ui/IconButton"
import NexusAvatar from "../components/ui/NexusAvatar"
import NexusBadge from "../components/ui/NexusBadge"
import NexusButton from "../components/ui/NexusButton"
import { useThemeStore } from "../stores/themeStore"
import A2uiMessageBlock, { type A2uiActionCallback } from "./A2uiMessageBlock"
import { splitA2uiSegments } from "../lib/a2ui"
import type { Message, FileAttachment } from "../types"

SyntaxHighlighter.registerLanguage("javascript", js)
SyntaxHighlighter.registerLanguage("js", js)
SyntaxHighlighter.registerLanguage("typescript", ts)
SyntaxHighlighter.registerLanguage("ts", ts)
SyntaxHighlighter.registerLanguage("python", py)
SyntaxHighlighter.registerLanguage("py", py)
SyntaxHighlighter.registerLanguage("bash", bash)
SyntaxHighlighter.registerLanguage("sh", bash)
SyntaxHighlighter.registerLanguage("json", json)
SyntaxHighlighter.registerLanguage("sql", sql)
SyntaxHighlighter.registerLanguage("css", css)
SyntaxHighlighter.registerLanguage("markup", markup)
SyntaxHighlighter.registerLanguage("html", markup)
SyntaxHighlighter.registerLanguage("xml", markup)
SyntaxHighlighter.registerLanguage("tsx", tsx)
SyntaxHighlighter.registerLanguage("jsx", jsx)

interface ParsedAttachment {
  name: string
  url: string
  isImage: boolean
  fileId?: string
}

function extractFileIdFromUrl(url: string): string | undefined {
  if (!url) return undefined
  const filesMatch = url.match(/\/files\/([0-9a-fA-F-]{36})/i)
  if (filesMatch) return filesMatch[1]

  const attachmentMatch = url.match(/\/attachments\/[0-9a-fA-F-]{36}\/([0-9a-fA-F-]{36})/i)
  if (attachmentMatch) return attachmentMatch[1]

  const uuidMatches = url.match(
    /[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}/g
  )
  if (uuidMatches && uuidMatches.length > 0) {
    return uuidMatches[uuidMatches.length - 1]
  }
  return undefined
}

function parseMessageAttachments(
  content: string,
  explicitAttachments?: FileAttachment[]
): { text: string; attachments: ParsedAttachment[] } {
  const attachments: ParsedAttachment[] = []
  let remainingText = content || ""

  if (explicitAttachments && explicitAttachments.length > 0) {
    explicitAttachments.forEach((att) => {
      const isImg =
        (att.contentType?.startsWith("image/") ?? false) ||
        /\.(png|jpe?g|gif|webp|bmp)$/i.test(att.name || att.url)
      const downloadUrl = att.download_url || att.url
      attachments.push({
        name: att.name || "Attachment",
        url: downloadUrl,
        isImage: isImg,
        fileId: att.id || extractFileIdFromUrl(downloadUrl),
      })
    })
  }

  const imgRegex = /!\[(.*?)\]\((https?:\/\/[^\s)]+)\)/g
  let imgMatch: RegExpExecArray | null
  while ((imgMatch = imgRegex.exec(content || "")) !== null) {
    const name = imgMatch[1] || "Image"
    const url = imgMatch[2]
    if (!attachments.some((a) => a.url === url)) {
      attachments.push({
        name,
        url,
        isImage: true,
        fileId: extractFileIdFromUrl(url),
      })
    }
    remainingText = remainingText.replace(imgMatch[0], "")
  }

  const linkRegex = /\[(.*?)\]\((https?:\/\/[^\s)]+)\)/g
  let linkMatch: RegExpExecArray | null
  while ((linkMatch = linkRegex.exec(content || "")) !== null) {
    const name = linkMatch[1] || "Document"
    const url = linkMatch[2]
    if (!attachments.some((a) => a.url === url)) {
      const isImg =
        /\.(png|jpe?g|gif|webp|bmp)$/i.test(name) ||
        /\.(png|jpe?g|gif|webp|bmp)(\?.*)?$/i.test(url)
      attachments.push({
        name,
        url,
        isImage: isImg,
        fileId: extractFileIdFromUrl(url),
      })
    }
    remainingText = remainingText.replace(linkMatch[0], "")
  }

  return { text: remainingText.trim(), attachments }
}

function getRelativeTime(dateStr?: string): string {
  if (!dateStr) return ""
  const now = Date.now()
  const then = new Date(dateStr).getTime()
  if (Number.isNaN(then)) return ""
  const diff = Math.floor((now - then) / 1000)
  if (diff < 60) return "just now"
  if (diff < 3600) return `${Math.floor(diff / 60)}m ago`
  if (diff < 86400) return `${Math.floor(diff / 3600)}h ago`
  return `${Math.floor(diff / 86400)}d ago`
}

function formatTime(iso?: string): string {
  if (!iso) return ""
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ""
  return d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })
}

function formatFullDate(iso?: string): string | undefined {
  if (!iso) return undefined
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return undefined
  return d.toLocaleString()
}

const CodeBlockHeader = memo(function CodeBlockHeader({
  language,
  code,
}: {
  language: string
  code: string
}) {
  const [copied, setCopied] = useState(false)

  const handleCopy = useCallback(() => {
    navigator.clipboard.writeText(code)
    setCopied(true)
    setTimeout(() => setCopied(false), 2000)
  }, [code])

  return (
    <div className="bg-nexus-surface px-3 py-1.5 text-xs text-nexus-muted border-b border-nexus-border flex justify-between items-center select-none">
      <span className="lowercase font-mono">{language}</span>
      <button
        type="button"
        onClick={handleCopy}
        aria-label="Copy code to clipboard"
        className="hover:text-nexus-text transition-colors px-2 py-0.5 rounded hover:bg-nexus-hover"
      >
        {copied ? <span className="text-nexus-success font-medium">Copied</span> : "Copy"}
      </button>
    </div>
  )
})

type Props = {
  message: Message
  currentUserId: string
  currentUserImage?: string | null
  isStreaming?: boolean
  isGrouped?: boolean
  onReply?: (message: Message) => void
  onDelete: (messageId: string, type: "everyone" | "me") => void
  onEdit?: (messageId: string, content: string) => void
  onReact?: (emoji: string) => void
  onOpenThread?: () => void
  onA2uiAction?: A2uiActionCallback
}

const MessageBubble = memo(function MessageBubble({
  message,
  currentUserId,
  currentUserImage,
  onReply,
  onDelete,
  onEdit,
  onReact,
  onOpenThread,
  onA2uiAction,
  isStreaming = false,
  isGrouped = false,
}: Props) {
  const normalizedCurrent = (currentUserId || "").trim().toLowerCase()
  const normalizedSender = (message.sender || "").trim().toLowerCase()
  const isMe =
    message.role === "user" && Boolean(normalizedCurrent) && normalizedSender === normalizedCurrent
  const isAI = message.role === "assistant"
  const resolvedTheme = useThemeStore((s) => s.resolvedTheme)

  const [showMenu, setShowMenu] = useState(false)
  const [showReactionPicker, setShowReactionPicker] = useState(false)
  const [isEditing, setIsEditing] = useState(false)
  const [editContent, setEditContent] = useState(message.content)
  const [lightboxUrl, setLightboxUrl] = useState<string | null>(null)
  const aiSegments = useMemo(
    () => (isAI ? splitA2uiSegments(message.content || "") : []),
    [isAI, message.content]
  )
  const [refreshedUrls, setRefreshedUrls] = useState<Record<string, string>>({})
  const menuContainerRef = useRef<HTMLDivElement>(null)
  const lightboxRef = useRef<HTMLDivElement>(null)
  const previousFocusRef = useRef<HTMLElement | null>(null)

  // Close menus on outside click or Escape
  useEffect(() => {
    if (!showMenu && !showReactionPicker) return
    const handleMouseDown = (e: MouseEvent) => {
      if (menuContainerRef.current && !menuContainerRef.current.contains(e.target as Node)) {
        setShowMenu(false)
        setShowReactionPicker(false)
      }
    }
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setShowMenu(false)
        setShowReactionPicker(false)
      }
    }
    window.addEventListener("mousedown", handleMouseDown)
    window.addEventListener("keydown", handleKeyDown)
    return () => {
      window.removeEventListener("mousedown", handleMouseDown)
      window.removeEventListener("keydown", handleKeyDown)
    }
  }, [showMenu, showReactionPicker])

  // Lightbox accessibility: Escape key, focus trapping, scroll locking, focus restore
  useEffect(() => {
    if (!lightboxUrl) return

    previousFocusRef.current = document.activeElement as HTMLElement | null

    const closeBtn = lightboxRef.current?.querySelector<HTMLButtonElement>("button")
    closeBtn?.focus()

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault()
        setLightboxUrl(null)
        return
      }

      if (e.key === "Tab" && lightboxRef.current) {
        const focusableElements = lightboxRef.current.querySelectorAll<HTMLElement>(
          'button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])'
        )
        if (focusableElements.length === 0) return
        const first = focusableElements[0]
        const last = focusableElements[focusableElements.length - 1]

        if (e.shiftKey) {
          if (document.activeElement === first || document.activeElement === lightboxRef.current) {
            e.preventDefault()
            last.focus()
          }
        } else {
          if (document.activeElement === last) {
            e.preventDefault()
            first.focus()
          }
        }
      }
    }

    const originalOverflow = document.body.style.overflow
    document.body.style.overflow = "hidden"
    window.addEventListener("keydown", handleKeyDown)

    return () => {
      window.removeEventListener("keydown", handleKeyDown)
      document.body.style.overflow = originalOverflow
      if (previousFocusRef.current && typeof previousFocusRef.current.focus === "function") {
        previousFocusRef.current.focus()
      }
    }
  }, [lightboxUrl])

  const { text: cleanText, attachments } = useMemo(
    () => parseMessageAttachments(message.content, message.attachments),
    [message.content, message.attachments]
  )

  const getEffectiveUrl = useCallback(
    (att: ParsedAttachment) => refreshedUrls[att.url] || att.url,
    [refreshedUrls]
  )

  const handleImageError = useCallback(
    async (att: ParsedAttachment) => {
      const fileId = att.fileId || extractFileIdFromUrl(att.url)
      if (!fileId || refreshedUrls[att.url]) return
      try {
        const res = await downloadFile(fileId)
        if (res.download_url) {
          setRefreshedUrls((prev) => ({ ...prev, [att.url]: res.download_url }))
        }
      } catch (err) {
        console.warn("Failed to refresh expired image attachment URL", err)
      }
    },
    [refreshedUrls]
  )

  const handleDownloadAttachment = useCallback(
    async (e: React.MouseEvent, att: ParsedAttachment) => {
      e.preventDefault()
      let downloadUrl = refreshedUrls[att.url] || att.url
      const fileId = att.fileId || extractFileIdFromUrl(att.url)

      if (fileId) {
        try {
          const res = await downloadFile(fileId)
          if (res.download_url) {
            downloadUrl = res.download_url
            setRefreshedUrls((prev) => ({ ...prev, [att.url]: res.download_url }))
          }
        } catch (err) {
          console.warn("Failed to refresh pre-signed download URL, using original URL", err)
        }
      }

      const anchor = document.createElement("a")
      anchor.href = downloadUrl
      anchor.download = att.name
      anchor.target = "_blank"
      anchor.rel = "noopener noreferrer"
      document.body.appendChild(anchor)
      anchor.click()
      document.body.removeChild(anchor)
    },
    [refreshedUrls]
  )

  const handleSaveEdit = useCallback(() => {
    if (onEdit && editContent.trim() !== message.content) {
      onEdit(message.id, editContent)
    }
    setIsEditing(false)
  }, [onEdit, editContent, message.content, message.id])

  const handleReact = useCallback(
    (emoji: string) => {
      onReact?.(emoji)
      setShowReactionPicker(false)
    },
    [onReact]
  )

  const senderDisplayName = isAI
    ? "Nexus AI"
    : message.sender_name || message.sender || (isMe ? "You" : "User")
  const avatarSrc = message.sender_image || (isMe ? currentUserImage : undefined)
  const timeStr = formatTime(message.created_at)
  const fullDateStr = formatFullDate(message.created_at)

  if (message.is_deleted) {
    return (
      <div
        id={"msg_" + message.id}
        className={`flex gap-3 px-5 py-1.5 items-center text-[13px] italic text-nexus-muted ${
          isMe ? "flex-row-reverse" : ""
        }`}
      >
        <div className={`w-9 shrink-0 flex ${isMe ? "justify-start pl-0.5" : "justify-end pr-0.5"}`}>
          <Ban className="w-3.5 h-3.5 text-nexus-muted" />
        </div>
        <span>This message was deleted</span>
      </div>
    )
  }

  return (
    <div
      id={"msg_" + message.id}
      className={`group relative flex gap-3 px-5 hover:bg-nexus-hover/40 transition-colors ${
        isMe ? "flex-row-reverse" : ""
      } ${isGrouped ? "py-0.5" : "pt-2 pb-0.5 mt-1"}`}
    >
      {/* Floating hover action toolbar */}
      <div
        ref={menuContainerRef}
        className={`absolute -top-4 ${
          isMe ? "left-5" : "right-5"
        } z-20 flex items-center gap-0.5 p-0.5 rounded-md border border-nexus-border bg-nexus-card shadow-popover transition-opacity duration-150 ${
          showMenu || showReactionPicker
            ? "opacity-100"
            : "opacity-0 group-hover:opacity-100 focus-within:opacity-100"
        }`}
      >
        <div className="relative">
          <IconButton
            label="Add reaction"
            size="sm"
            active={showReactionPicker}
            onClick={() => {
              setShowReactionPicker((p) => !p)
              setShowMenu(false)
            }}
          >
            <SmilePlus className="w-3.5 h-3.5" />
          </IconButton>
          {showReactionPicker && (
            <div className="absolute top-full right-0 mt-1 z-30">
              <QuickReactionPicker visible={showReactionPicker} onSelect={handleReact} />
            </div>
          )}
        </div>

        <IconButton
          label="Reply"
          size="sm"
          onClick={() => {
            onReply?.(message)
            setShowMenu(false)
            setShowReactionPicker(false)
          }}
        >
          <Reply className="w-3.5 h-3.5" />
        </IconButton>

        <IconButton
          label="Reply in thread"
          size="sm"
          onClick={() => {
            onOpenThread?.()
            setShowMenu(false)
            setShowReactionPicker(false)
          }}
        >
          <MessageSquare className="w-3.5 h-3.5" />
        </IconButton>

        <div className="relative">
          <IconButton
            label="More actions"
            size="sm"
            active={showMenu}
            onClick={() => {
              setShowMenu((p) => !p)
              setShowReactionPicker(false)
            }}
          >
            <MoreHorizontal className="w-3.5 h-3.5" />
          </IconButton>

          {showMenu && (
            <div role="menu" aria-label="Message actions" className="nx-menu absolute top-full right-0 mt-1 z-30">
              {isMe && (
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setEditContent(message.content)
                    setIsEditing(true)
                    setShowMenu(false)
                  }}
                  className="nx-menu-item"
                >
                  <Pencil className="w-3.5 h-3.5 text-nexus-muted" />
                  <span>Edit</span>
                </button>
              )}

              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  navigator.clipboard.writeText(message.content)
                  setShowMenu(false)
                }}
                className="nx-menu-item"
              >
                <Copy className="w-3.5 h-3.5 text-nexus-muted" />
                <span>Copy text</span>
              </button>

              <div className="nx-menu-separator" role="separator" />

              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  onDelete(message.id, "me")
                  setShowMenu(false)
                }}
                className="nx-menu-item-danger"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>Delete for me</span>
              </button>

              {isMe && (
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    onDelete(message.id, "everyone")
                    setShowMenu(false)
                  }}
                  className="nx-menu-item-danger"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>Delete for everyone</span>
                </button>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Avatar or grouped hover timestamp */}
      {isGrouped ? (
        <div className={`w-9 shrink-0 pt-px ${isMe ? "text-left pl-0.5" : "text-right pr-0.5"}`}>
          {timeStr && (
            <span
              title={fullDateStr}
              className="text-[11px] text-nexus-muted tabular-nums leading-[22px] opacity-0 group-hover:opacity-100 transition-opacity select-none"
            >
              {timeStr}
            </span>
          )}
        </div>
      ) : (
        <div className="w-9 shrink-0 pt-0.5">
          {isAI ? (
            <div className="w-9 h-9 rounded-md bg-nexus-primary text-white flex items-center justify-center shrink-0">
              <Bot className="w-[18px] h-[18px]" />
            </div>
          ) : (
            <NexusAvatar
              src={avatarSrc ? getImageUrl(avatarSrc) : undefined}
              name={senderDisplayName}
              size="md"
            />
          )}
        </div>
      )}

      {/* Message body */}
      <div className={`min-w-0 flex-1 flex flex-col ${isMe ? "items-end" : "items-start"}`}>
        {!isGrouped && (
          <div className={`flex items-baseline gap-2 mb-1 ${isMe ? "flex-row-reverse" : ""}`}>
            <span className="text-sm font-semibold text-nexus-text truncate">
              {isMe ? "You" : senderDisplayName}
            </span>
            {isAI && <NexusBadge variant="outline">AI</NexusBadge>}
            {timeStr && (
              <span className="text-xs text-nexus-muted tabular-nums" title={fullDateStr}>
                {timeStr}
              </span>
            )}
            {message.is_edited && (
              <span className="text-xs text-nexus-muted">(edited)</span>
            )}
          </div>
        )}

        {/* Reply reference */}
        {message.replyTo && (
          <div
            className="border-l-2 border-nexus-border pl-3 my-1 text-[13px] cursor-pointer hover:bg-nexus-hover/40 rounded-r-md py-0.5 pr-2 transition-colors"
            onClick={() =>
              document
                .getElementById("msg_" + message.replyTo?.id)
                ?.scrollIntoView({ behavior: "smooth", block: "center" })
            }
          >
            <p className="font-semibold text-nexus-text text-xs">{message.replyTo.sender}</p>
            <p className="text-xs text-nexus-muted truncate">{message.replyTo.content}</p>
          </div>
        )}

        {/* Content */}
        <div className={`text-[14px] leading-[22px] text-nexus-text break-words ${isMe ? "max-w-[78%] flex flex-col items-end" : isAI ? "w-full" : "max-w-[78%]"}`}>
          {isEditing ? (
            <div className="flex flex-col gap-2 max-w-xl my-1">
              <textarea
                value={editContent}
                onChange={(e) => setEditContent(e.target.value)}
                className="w-full min-h-[72px] rounded-md bg-nexus-input border border-nexus-border px-3 py-2 text-sm text-nexus-text resize-none focus:outline-none focus:border-nexus-primary/60 focus:ring-2 focus:ring-nexus-primary/15"
                autoFocus
              />
              <div className="flex justify-end gap-1.5">
                <NexusButton variant="ghost" size="sm" onClick={() => setIsEditing(false)}>
                  Cancel
                </NexusButton>
                <NexusButton variant="primary" size="sm" onClick={handleSaveEdit}>
                  Save
                </NexusButton>
              </div>
            </div>
          ) : isAI ? (
            <div className="max-w-none text-[14px] leading-[22px] text-nexus-text [&_pre]:m-0 [&_pre]:bg-transparent [&_p]:mb-1.5 [&_p:last-child]:mb-0 [&_ul]:list-disc [&_ul]:pl-5 [&_ul]:mb-1.5 [&_ol]:list-decimal [&_ol]:pl-5 [&_ol]:mb-1.5 [&_li]:mb-0.5 [&_a]:text-nexus-accent [&_a]:underline [&_blockquote]:border-l-2 [&_blockquote]:border-nexus-border [&_blockquote]:pl-3 [&_blockquote]:text-nexus-muted">
              {aiSegments.map((seg, idx) =>
                seg.type === "a2ui" ? (
                  <A2uiMessageBlock
                    key={`a2ui-${message.id}-${idx}`}
                    raw={seg.raw}
                    isStreaming={isStreaming && !seg.isComplete}
                    onAction={onA2uiAction}
                  />
                ) : (
                  <ReactMarkdown
                    key={`md-${message.id}-${idx}`}
                    remarkPlugins={[remarkGfm]}
                    urlTransform={(url) => sanitizeUrl(url)}
                    components={{
                      a({ href, children, ...props }) {
                        const safeHref = sanitizeUrl(href)
                        if (!safeHref || safeHref === "#") {
                          return <span>{children}</span>
                        }
                        return (
                          <a
                            href={safeHref}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="text-nexus-accent underline underline-offset-2"
                            {...props}
                          >
                            {children}
                          </a>
                        )
                      },
                      img({ src, alt, ...props }) {
                        const safeSrc = sanitizeUrl(src)
                        if (
                          !safeSrc ||
                          safeSrc.toLowerCase().endsWith(".svg") ||
                          safeSrc.toLowerCase().includes("image/svg+xml")
                        ) {
                          return (
                            <span className="text-xs text-nexus-muted italic block my-1">
                              [Image blocked: vector SVG images are not permitted]
                            </span>
                          )
                        }
                        return (
                          <img
                            src={safeSrc}
                            alt={alt || "Embedded image"}
                            loading="lazy"
                            decoding="async"
                            referrerPolicy="no-referrer"
                            onClick={() => setLightboxUrl(safeSrc)}
                            className="max-w-full max-h-72 object-contain rounded-md my-1.5 border border-nexus-border cursor-pointer hover:opacity-95 transition-opacity"
                            {...props}
                          />
                        )
                      },
                      code({ className, children, ...props }) {
                        const match = /language-(\w+)/.exec(className || "")
                        const codeString = String(children).replace(/\n$/, "")
                        return match ? (
                          <div className="rounded-md overflow-hidden my-2 border border-nexus-border">
                            <CodeBlockHeader language={match[1]} code={codeString} />
                            <SyntaxHighlighter
                              style={resolvedTheme === "light" ? oneLight : vscDarkPlus}
                              language={match[1]}
                              PreTag="div"
                              codeTagProps={{ style: { background: "transparent" } }}
                              customStyle={{
                                margin: 0,
                                background: "rgb(var(--nexus-surface))",
                                borderRadius: 0,
                                fontSize: 12.5,
                                padding: "12px 16px",
                              }}
                            >
                              {codeString}
                            </SyntaxHighlighter>
                          </div>
                        ) : (
                          <code
                            className={
                              className ||
                              "bg-nexus-surface border border-nexus-border/60 rounded px-1 py-px font-mono text-[12.5px] text-nexus-text"
                            }
                            {...props}
                          >
                            {children}
                          </code>
                        )
                      },
                    }}
                  >
                    {seg.content}
                  </ReactMarkdown>
                )
              )}
              {isStreaming && (
                <span className="streaming-cursor" aria-hidden="true">
                  ▍
                </span>
              )}
            </div>
          ) : (
            <div className={`flex flex-col gap-1.5 ${isMe ? "items-end" : "items-start"}`}>
              {cleanText && (
                <div
                  className={`whitespace-pre-wrap text-left ${
                    isMe
                      ? "bg-nexus-primary text-white rounded-2xl rounded-tr-sm px-3.5 py-2 shadow-sm"
                      : "bg-nexus-surface border border-nexus-border/70 text-nexus-text rounded-2xl rounded-tl-sm px-3.5 py-2"
                  }`}
                >
                  {cleanText}
                  {isGrouped && message.is_edited && (
                    <span className={`text-xs ml-1.5 ${isMe ? "text-white/75" : "text-nexus-muted"}`}>
                      (edited)
                    </span>
                  )}
                </div>
              )}
              {attachments.length > 0 && (
                <div className="flex flex-col gap-1.5 mt-1">
                  {attachments.map((att, idx) => {
                    const effectiveUrl = getEffectiveUrl(att)
                    return att.isImage ? (
                      <div
                        key={idx}
                        className="overflow-hidden rounded-md border border-nexus-border max-w-sm cursor-pointer hover:opacity-95 transition-opacity"
                        onClick={() => setLightboxUrl(effectiveUrl)}
                      >
                        <img
                          src={effectiveUrl}
                          alt={att.name}
                          loading="lazy"
                          onError={() => handleImageError(att)}
                          className="max-h-72 w-auto object-contain"
                        />
                      </div>
                    ) : (
                      <a
                        key={idx}
                        href={effectiveUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        download={att.name}
                        onClick={(e) => handleDownloadAttachment(e, att)}
                        className="flex items-center gap-3 w-full max-w-[360px] h-14 px-3 rounded-lg border border-nexus-border bg-nexus-card hover:bg-nexus-hover transition-colors no-underline text-nexus-text"
                      >
                        <div className="w-8 h-8 rounded-md bg-nexus-surface text-nexus-muted flex items-center justify-center shrink-0">
                          <FileText className="w-4 h-4" />
                        </div>
                        <div className="min-w-0 flex-1">
                          <p className="text-[13px] font-medium text-nexus-text truncate">
                            {att.name}
                          </p>
                          <span className="text-xs text-nexus-muted">Download file</span>
                        </div>
                        <Download className="w-4 h-4 text-nexus-muted shrink-0" />
                      </a>
                    )
                  })}
                </div>
              )}
            </div>
          )}
        </div>

        {/* Reaction badges */}
        {message.reactions && Object.keys(message.reactions).length > 0 && (
          <ReactionBar
            reactions={message.reactions}
            currentUserEmail={currentUserId}
            onReact={handleReact}
            isMe={isMe}
          />
        )}

        {/* Thread indicator */}
        {(message.thread_count || 0) > 0 && (
          <button
            type="button"
            onClick={onOpenThread}
            className="mt-1 inline-flex items-center gap-1.5 h-7 px-1.5 rounded-md text-xs font-medium text-nexus-accent hover:bg-nexus-hover transition-colors"
            aria-label={`${message.thread_count} thread replies`}
          >
            <MessageSquare className="w-3.5 h-3.5" />
            <span className="tabular-nums">
              {message.thread_count} {message.thread_count === 1 ? "reply" : "replies"}
            </span>
            {message.thread_last_reply_at && (
              <span className="text-nexus-muted font-normal">
                Last reply {getRelativeTime(message.thread_last_reply_at)}
              </span>
            )}
          </button>
        )}
      </div>

      {/* Lightbox Modal */}
      {lightboxUrl &&
        createPortal(
          <div
            ref={lightboxRef}
            role="dialog"
            aria-modal="true"
            aria-label="Image preview"
            tabIndex={-1}
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 animate-[fadeIn_0.15s_ease-out]"
            onClick={() => setLightboxUrl(null)}
          >
            <button
              type="button"
              onClick={() => setLightboxUrl(null)}
              className="absolute top-4 right-4 h-8 w-8 rounded-md bg-nexus-card border border-nexus-border text-nexus-text hover:bg-nexus-hover flex items-center justify-center transition-colors z-10"
              aria-label="Close image preview"
            >
              <X className="w-4 h-4" />
            </button>
            <img
              src={lightboxUrl}
              alt="Preview"
              className="max-h-[90vh] max-w-[90vw] object-contain rounded-lg shadow-modal animate-[scaleIn_0.15s_ease-out]"
              onClick={(e) => e.stopPropagation()}
            />
          </div>,
          document.body
        )}
    </div>
  )
})

export default MessageBubble
