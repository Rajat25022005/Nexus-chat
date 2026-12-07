import { cn } from "../../lib/utils"
import { Loader2 } from "lucide-react"
import { type ReactNode, type ButtonHTMLAttributes } from "react"

type NexusButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: "primary" | "secondary" | "danger" | "ghost"
  size?: "sm" | "md" | "lg"
  children: ReactNode
  loading?: boolean
  fullWidth?: boolean
}

export default function NexusButton({
  variant = "primary",
  size = "md",
  children,
  loading = false,
  fullWidth = false,
  type = "button",
  className,
  disabled,
  ...props
}: NexusButtonProps) {
  const variants = {
    primary: "bg-nexus-primary text-white hover:bg-nexus-primary-light",
    secondary: "bg-nexus-card text-nexus-text border border-nexus-border hover:bg-nexus-hover",
    danger: "bg-nexus-danger text-white hover:opacity-90",
    ghost: "bg-transparent text-nexus-muted hover:text-nexus-text hover:bg-nexus-hover",
  }

  const sizes = {
    sm: "h-7 px-2.5 text-xs",
    md: "h-8 px-3 text-[13px]",
    lg: "h-10 px-4 text-sm",
  }

  return (
    <button
      type={type}
      aria-busy={loading}
      className={cn(
        "relative inline-flex items-center justify-center gap-1.5 rounded-md font-medium transition-colors",
        "disabled:opacity-50 disabled:cursor-not-allowed",
        variants[variant],
        sizes[size],
        fullWidth && "w-full",
        className
      )}
      disabled={disabled || loading}
      {...props}
    >
      {loading && (
        <span className="absolute inset-0 flex items-center justify-center">
          <Loader2 className="w-3.5 h-3.5 animate-spin" />
        </span>
      )}
      <span className={cn("inline-flex items-center justify-center gap-1.5", loading && "opacity-0")}>
        {children}
      </span>
    </button>
  )
}
