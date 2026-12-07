import { memo } from "react"
import { Menu, Search, Users, Hash, AtSign, PanelRight } from "lucide-react"
import IconButton from "../components/ui/IconButton"

type Props = {
  title: string
  groupName: string
  typingUser?: { name: string; isAi: boolean } | null
  onToggleSidebar: () => void
  onToggleInfo: () => void
  onOpenDetails: () => void
  onOpenCommandPalette: () => void
}

const ChatHeader = memo(function ChatHeader({
  title,
  groupName,
  typingUser,
  onToggleSidebar,
  onToggleInfo,
  onOpenDetails,
  onOpenCommandPalette,
}: Props) {
  const isDirectMessage = groupName === "Direct Message"

  return (
    <header className="flex items-center justify-between border-b border-nexus-border bg-nexus-header px-4 h-12 shrink-0 z-10">
      {/* Left */}
      <div className="flex items-center gap-2 min-w-0">
        <IconButton
          label="Toggle navigation sidebar"
          onClick={onToggleSidebar}
          className="md:hidden -ml-1.5"
        >
          <Menu className="w-4 h-4" />
        </IconButton>

        {isDirectMessage ? (
          <AtSign className="w-4 h-4 text-nexus-muted shrink-0" aria-hidden="true" />
        ) : (
          <Hash className="w-4 h-4 text-nexus-muted shrink-0" aria-hidden="true" />
        )}

        <p className="text-[15px] font-semibold text-nexus-text truncate max-w-[200px] sm:max-w-[300px]">
          {title || "Chat"}
        </p>

        {(typingUser || groupName) && (
          <span className="hidden md:inline text-nexus-border select-none" aria-hidden="true">
            |
          </span>
        )}

        {typingUser ? (
          <p className="text-xs text-nexus-muted truncate">
            {typingUser.isAi ? "Nexus AI is thinking..." : `${typingUser.name} is typing...`}
          </p>
        ) : groupName ? (
          <p className="hidden md:block text-[13px] text-nexus-muted truncate">{groupName}</p>
        ) : null}
      </div>

      {/* Right */}
      <div className="flex items-center gap-1">
        <button
          type="button"
          onClick={onOpenCommandPalette}
          aria-label="Search channels, workspaces, or actions"
          title="Search (⌘K)"
          className="inline-flex items-center justify-center gap-1.5 h-8 px-2 rounded-md text-nexus-muted hover:text-nexus-text hover:bg-nexus-hover transition-colors"
        >
          <Search className="w-4 h-4" />
          <kbd className="nx-kbd hidden lg:inline-flex">⌘K</kbd>
        </button>

        <IconButton label="View workspace members and details" onClick={onOpenDetails}>
          <Users className="w-4 h-4" />
        </IconButton>

        <IconButton
          label="Toggle conversation details panel"
          onClick={onToggleInfo}
          className="hidden md:inline-flex"
        >
          <PanelRight className="w-4 h-4" />
        </IconButton>
      </div>
    </header>
  )
})

export default ChatHeader
