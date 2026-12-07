import { cn } from "../../lib/utils"
import { type ReactNode } from "react"

type NexusBadgeProps = {
  children: ReactNode
  variant?: "primary" | "outline" | "ghost"
  className?: string
  icon?: ReactNode
}

export default function NexusBadge({ children, variant = "ghost", className, icon }: NexusBadgeProps) {
  const variants = {
    primary: "bg-nexus-primary text-white border-nexus-primary",
    outline: "bg-transparent text-nexus-muted border-nexus-border",
    ghost: "bg-nexus-surface text-nexus-muted border-nexus-border-subtle",
  }

  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 h-5 px-1.5 rounded-md border text-[11px] font-medium",
        variants[variant],
        className
      )}
    >
      {icon}
      {children}
    </span>
  )
}
