import React, { useEffect, useRef } from "react"
import { FileText, HelpCircle, Code, Languages, Target, Info } from "lucide-react"
import { cn } from "../lib/utils"

export type SlashCommand = {
  command: string
  icon: React.ReactNode
  label: string
  description: string
  action: "ai" | "local"
  template?: string
}

// eslint-disable-next-line react-refresh/only-export-components
export const COMMANDS: SlashCommand[] = [
  {
    command: "/summarize",
    icon: <FileText className="w-4 h-4" />,
    label: "Summarize",
    description: "Summarize recent conversation",
    action: "ai",
    template: "Summarize the last 20 messages in this conversation",
  },
  {
    command: "/explain",
    icon: <HelpCircle className="w-4 h-4" />,
    label: "Explain",
    description: "Explain a topic in detail",
    action: "ai",
    template: "Explain in detail: {input}",
  },
  {
    command: "/code",
    icon: <Code className="w-4 h-4" />,
    label: "Generate Code",
    description: "Write code for a task",
    action: "ai",
    template: "Write code for: {input}",
  },
  {
    command: "/translate",
    icon: <Languages className="w-4 h-4" />,
    label: "Translate",
    description: "Translate text to English",
    action: "ai",
    template: "Translate the following to English: {input}",
  },
  {
    command: "/goal",
    icon: <Target className="w-4 h-4" />,
    label: "Set Goal",
    description: "Set a goal and track progress",
    action: "ai",
    template: "Help me create an actionable plan with milestones for this goal: {input}",
  },
  {
    command: "/help",
    icon: <Info className="w-4 h-4" />,
    label: "Help",
    description: "Show available commands",
    action: "local",
  },
]

// eslint-disable-next-line react-refresh/only-export-components
export const getFilteredCommands = (filter: string): SlashCommand[] => {
  const normalizedFilter = filter.toLowerCase()
  return COMMANDS.filter((cmd) => cmd.command.toLowerCase().includes(normalizedFilter))
}

type Props = {
  filter: string
  activeIndex: number
  onSelect: (command: SlashCommand) => void
  onClose?: () => void
  visible: boolean
}

const SlashCommandMenu = React.memo(({ filter, activeIndex, onSelect, visible }: Props) => {
  const filteredCommands = getFilteredCommands(filter)
  const scrollRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (scrollRef.current && filteredCommands.length > 0) {
      const activeEl = scrollRef.current.children[activeIndex] as HTMLElement
      if (activeEl) {
        activeEl.scrollIntoView({ block: "nearest" })
      }
    }
  }, [activeIndex, filteredCommands.length])

  if (!visible || filteredCommands.length === 0) return null

  return (
    <div className="nx-menu absolute bottom-full left-0 mb-2 w-80 z-50 overflow-hidden">
      <div className="nx-section-label px-2 pt-1 pb-1.5">Commands</div>
      <div ref={scrollRef} className="max-h-64 overflow-y-auto scrollbar-thin flex flex-col gap-0.5">
        {filteredCommands.map((command, idx) => {
          const isActive = idx === activeIndex
          return (
            <button
              key={command.command}
              type="button"
              className={cn(
                "w-full h-8 px-2 flex items-center gap-2.5 rounded-md text-left transition-colors",
                isActive ? "bg-nexus-hover text-nexus-text" : "text-nexus-text hover:bg-nexus-hover"
              )}
              onClick={() => onSelect(command)}
              aria-label={`Select command ${command.command}`}
            >
              <span className="shrink-0 text-nexus-muted">{command.icon}</span>
              <span className="font-mono text-[13px] font-medium text-nexus-text shrink-0">
                {command.command}
              </span>
              <span className="text-xs text-nexus-muted truncate">{command.description}</span>
            </button>
          )
        })}
      </div>
    </div>
  )
})

SlashCommandMenu.displayName = "SlashCommandMenu"

export default SlashCommandMenu
