import type { SVGProps } from "react"
import { cn } from "../../lib/utils"

/**
 * Refined geometric channel symbol replacing raw `#` hash icons across Nexus Chat.
 * Compatible with Lucide-style `className` and standard SVG attributes.
 */
export default function ChannelIcon({ className, ...props }: SVGProps<SVGSVGElement>) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 20 20"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.65"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className={cn("w-4 h-4 shrink-0", className)}
      {...props}
    >
      <path d="M4.5 3.75h11A1.75 1.75 0 0 1 17.25 5.5v7a1.75 1.75 0 0 1-1.75 1.75H9.2l-3.45 2.5v-2.5H4.5A1.75 1.75 0 0 1 2.75 12.5v-7A1.75 1.75 0 0 1 4.5 3.75Z" />
      <path d="M6.75 8h6.5" />
      <path d="M6.75 10.75h4" />
    </svg>
  )
}
