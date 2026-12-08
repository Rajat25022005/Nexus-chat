import { cn } from "../../lib/utils"

type NexusLogoProps = {
  size?: "xs" | "sm" | "md" | "lg"
  showWordmark?: boolean
  wordmarkClassName?: string
  className?: string
}

const badgeSizes = {
  xs: "w-5 h-5 rounded-[5px]",
  sm: "w-6 h-6 rounded-md",
  md: "w-7 h-7 rounded-lg",
  lg: "w-9 h-9 rounded-xl",
}

const iconSizes = {
  xs: "w-3 h-3",
  sm: "w-3.5 h-3.5",
  md: "w-4 h-4",
  lg: "w-5 h-5",
}

export default function NexusLogo({
  size = "sm",
  showWordmark = false,
  wordmarkClassName,
  className,
}: NexusLogoProps) {
  return (
    <span className={cn("inline-flex items-center gap-2.5 shrink-0 select-none", className)}>
      <span
        className={cn(
          "inline-flex items-center justify-center bg-gradient-to-b from-white to-[#E8EAEE] text-[#09090B] shadow-[0_1px_2px_rgba(0,0,0,0.28)] ring-1 ring-black/10 dark:ring-white/15 shrink-0",
          badgeSizes[size]
        )}
        aria-hidden="true"
      >
        <svg
          xmlns="http://www.w3.org/2000/svg"
          viewBox="16.897 95.742 578.207 600.517"
          className={cn("fill-current", iconSizes[size])}
        >
          <path d="M16.897 696.259V95.742L372.48 311.7s10.494-18.844-4.455-30.427l-14.949-11.551-18.844-13.695 115.272-69.368v268.43L119.892 255.994v324.794s2.476 57.817-22.242 72.041-80.753 43.43-80.753 43.43z" />
          <path d="M595.104 95.742v600.517L239.52 480.301s-10.494 18.844 4.455 30.427l14.949 11.551 18.844 13.695-115.271 69.367V336.945l329.611 199.062V211.179s-2.475-57.817 22.242-72.041c24.718-14.223 80.754-43.396 80.754-43.396z" />
        </svg>
      </span>
      {showWordmark && (
        <span className={cn("text-[15px] font-semibold tracking-tight text-nexus-text", wordmarkClassName)}>
          Nexus
        </span>
      )}
    </span>
  )
}
