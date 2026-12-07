import { memo } from "react"
import { Menu, Search, Users, AtSign, PanelRight } from "lucide-react"
import IconButton from "../components/ui/IconButton"
import ChannelIcon from "../components/ui/ChannelIcon"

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
    <header className="flex items-center justify-between border-b border-nexus-border/80 bg-nexus-header/95 backdrop-blur-sm px-4 h-[52px] shrink-0 z-10">
      {/* Left */}
      <div className="flex items-center gap-2.5 min-w-0">
        <IconButton
          label="Toggle navigation sidebar"
          onClick={onToggleSidebar}
          className="md:hidden -ml-1.5"
        >
          <Menu className="w-4 h-4" />
        </IconButton>

        <span
          className="w-6 h-6 rounded-md bg-nexus-surface border border-nexus-border/70 text-nexus-muted flex items-center justify-center shrink-0"
          aria-hidden="true"
        >
          {isDirectMessage ? (
            <AtSign className="w-3.5 h-3.5" />
          ) : (
            <ChannelIcon className="w-3.5 h-3.5" />
          )}
        </span>

        <h1 className="text-[14.5px] font-semibold tracking-tight text-nexus-text truncate max-w-[200px] sm:max-w-[300px]">
          {title || "Chat"}
        </h1>

        {typingUser ? (
          <span className="inline-flex items-center gap-1.5 rounded-full bg-nexus-surface border border-nexus-border/60 px-2.5 py-0.5 text-[11px] font-medium text-nexus-muted truncate">
            <span className="w-1.5 h-1.5 rounded-full bg-nexus-accent animate-pulse" />
            {typingUser.isAi ? "Nexus AI is responding…" : `${typingUser.name} is typing…`}
          </span>
        ) : groupName ? (
          <span className="hidden md:inline-flex items-center rounded-md bg-nexus-surface/80 border border-nexus-border/60 px-2 py-0.5 text-[11px] font-medium text-nexus-muted truncate">
            {groupName}
          </span>
        ) : null}
      </div>

      {/* Right */}
      <div className="flex items-center gap-1">
        <button
          type="button"
          onClick={onOpenCommandPalette}
          aria-label="Search channels, workspaces, or actions"
          title="Search (⌘K)"
          className="inline-flex items-center justify-center gap-1.5 h-8 px-2.5 rounded-lg text-nexus-muted hover:text-nexus-text hover:bg-nexus-hover transition-colors"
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
