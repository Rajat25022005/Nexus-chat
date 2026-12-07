import { cn } from "../../lib/utils"
import { getAvatarColor, getInitials } from "../../lib/avatar"

type NexusAvatarProps = {
  src?: string | null
  name?: string
  size?: "xs" | "sm" | "md" | "lg" | "xl"
  shape?: "circle" | "square"
  online?: boolean
  className?: string
}

const sizeMap = {
  xs: "w-5 h-5 text-[9px]",
  sm: "w-7 h-7 text-[11px]",
  md: "w-9 h-9 text-xs",
  lg: "w-14 h-14 text-base",
  xl: "w-20 h-20 text-xl",
}

const onlineSizeMap = {
  xs: "w-2 h-2",
  sm: "w-2.5 h-2.5",
  md: "w-2.5 h-2.5",
  lg: "w-3 h-3",
  xl: "w-3.5 h-3.5",
}

export default function NexusAvatar({
  src,
  name,
  size = "md",
  shape = "circle",
  online,
  className,
}: NexusAvatarProps) {
  const initials = getInitials(name)
  const bgColor = src ? undefined : getAvatarColor(name || "?")

  return (
    <div className={cn("relative inline-flex shrink-0", className)}>
      <div
        className={cn(
          "overflow-hidden flex items-center justify-center font-semibold",
          shape === "square" ? "rounded-md" : "rounded-full",
          src && "bg-nexus-surface",
          sizeMap[size]
        )}
        style={bgColor ? { backgroundColor: bgColor } : undefined}
      >
        {src ? (
          <img
            src={src}
            alt={name ? `${name}'s avatar` : "User avatar"}
            className="w-full h-full object-cover"
          />
        ) : (
          <span className="text-white select-none leading-none">{initials}</span>
        )}
      </div>
      {online !== undefined && (
        <span
          role="status"
          aria-label={online ? "Online" : "Offline"}
          className={cn(
            "absolute -bottom-0.5 -right-0.5 rounded-full ring-2 ring-nexus-sidebar",
            onlineSizeMap[size],
            online ? "bg-nexus-success" : "bg-nexus-muted"
          )}
        />
      )}
    </div>
  )
}
