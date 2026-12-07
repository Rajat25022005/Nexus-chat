import { memo } from "react"
import { cn } from "../lib/utils"

const EMOJIS = ["👍", "❤️", "😂", "🚀", "💡", "👀"]

export type ReactionBarProps = {
  reactions?: Record<string, string[]>
  currentUserEmail: string
  onReact: (emoji: string) => void
  isMe: boolean
}

export type QuickReactionPickerProps = {
  onSelect: (emoji: string) => void
  visible: boolean
}

export const QuickReactionPicker = memo(({ onSelect, visible }: QuickReactionPickerProps) => {
  if (!visible) return null

  return (
    <div
      className="inline-flex gap-0.5 rounded-lg border border-nexus-border bg-nexus-card shadow-popover p-1"
      role="group"
      aria-label="Reaction picker"
    >
      {EMOJIS.map((emoji) => (
        <button
          key={emoji}
          type="button"
          aria-label={`React with ${emoji}`}
          className="w-8 h-8 rounded-md flex items-center justify-center text-sm hover:bg-nexus-hover transition-colors"
          onClick={() => onSelect(emoji)}
        >
          {emoji}
        </button>
      ))}
    </div>
  )
})
QuickReactionPicker.displayName = "QuickReactionPicker"

export const ReactionBar = memo(
  ({ reactions, currentUserEmail, onReact }: ReactionBarProps) => {
    if (!reactions || Object.keys(reactions).length === 0) return null

    return (
      <div className="flex flex-wrap gap-1 mt-1.5">
        {Object.entries(reactions).map(([emoji, users]) => {
          if (users.length === 0) return null
          const hasReacted = users.includes(currentUserEmail)

          return (
            <button
              key={emoji}
              type="button"
              aria-label={`Toggle ${emoji} reaction`}
              className={cn(
                "inline-flex items-center gap-1 h-6 px-2 rounded-full text-xs cursor-pointer transition-colors border tabular-nums",
                hasReacted
                  ? "border-nexus-primary/50 bg-nexus-primary/10 text-nexus-text"
                  : "border-nexus-border bg-nexus-card hover:bg-nexus-hover text-nexus-text"
              )}
              onClick={() => onReact(emoji)}
            >
              <span>{emoji}</span>
              <span>{users.length}</span>
            </button>
          )
        })}
      </div>
    )
  }
)
ReactionBar.displayName = "ReactionBar"
