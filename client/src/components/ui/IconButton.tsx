import { forwardRef, type ButtonHTMLAttributes, type ReactNode } from "react"
import { cn } from "../../lib/utils"

type IconButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  label: string
  size?: "sm" | "md"
  active?: boolean
  children: ReactNode
}

const IconButton = forwardRef<HTMLButtonElement, IconButtonProps>(
  ({ label, size = "md", active = false, children, className, type = "button", ...props }, ref) => {
    return (
      <button
        ref={ref}
        type={type}
        aria-label={label}
        title={label}
        className={cn(
          "inline-flex items-center justify-center rounded-md text-nexus-muted hover:text-nexus-text hover:bg-nexus-hover transition-colors disabled:opacity-50 disabled:cursor-not-allowed shrink-0",
          size === "sm" ? "h-7 w-7" : "h-8 w-8",
          active && "bg-nexus-hover text-nexus-text",
          className
        )}
        {...props}
      >
        {children}
      </button>
    )
  }
)

IconButton.displayName = "IconButton"
export default IconButton
