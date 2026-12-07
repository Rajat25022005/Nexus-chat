import { useEffect, useRef } from "react"
import { CheckCircle2, AlertCircle, Info, X } from "lucide-react"
import IconButton from "./IconButton"
import gsap from "gsap"

export type ToastType = "success" | "error" | "info"

export type Toast = {
  id: string
  message: string
  type: ToastType
  title?: string
}

type NexusToastProps = {
  toast: Toast
  onDismiss: (id: string) => void
}

const icons = {
  success: <CheckCircle2 className="w-4 h-4 text-nexus-success shrink-0 mt-0.5" />,
  error: <AlertCircle className="w-4 h-4 text-nexus-danger shrink-0 mt-0.5" />,
  info: <Info className="w-4 h-4 text-nexus-warning shrink-0 mt-0.5" />,
}

const defaultTitles: Record<ToastType, string> = {
  success: "Success",
  error: "Error",
  info: "Notice",
}

export default function NexusToast({ toast, onDismiss }: NexusToastProps) {
  const ref = useRef<HTMLDivElement>(null)
  const onDismissRef = useRef(onDismiss)
  const toastIdRef = useRef(toast.id)

  useEffect(() => {
    onDismissRef.current = onDismiss
    toastIdRef.current = toast.id
  }, [onDismiss, toast.id])

  useEffect(() => {
    const el = ref.current
    if (!el) return

    const prefersReduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches

    gsap.fromTo(
      el,
      { x: 8, opacity: 0 },
      { x: 0, opacity: 1, duration: prefersReduced ? 0.01 : 0.18, ease: "power2.out" }
    )

    const timer = setTimeout(() => {
      onDismissRef.current(toastIdRef.current)
    }, 3500)

    return () => {
      clearTimeout(timer)
      gsap.killTweensOf(el)
    }
  }, [])

  const handleDismiss = () => {
    const el = ref.current
    if (!el) {
      onDismissRef.current(toastIdRef.current)
      return
    }
    const prefersReduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches
    gsap.to(el, {
      x: 8,
      opacity: 0,
      duration: prefersReduced ? 0.01 : 0.15,
      ease: "power2.in",
      onComplete: () => onDismissRef.current(toastIdRef.current),
    })
  }

  return (
    <div
      ref={ref}
      role={toast.type === "error" ? "alert" : "status"}
      aria-live="polite"
      className="w-[360px] max-w-[calc(100vw-2rem)] rounded-lg border border-nexus-border bg-nexus-card shadow-popover p-3"
    >
      <div className="flex items-start gap-2.5">
        {icons[toast.type]}
        <div className="min-w-0 flex-1">
          <p className="text-[13px] font-semibold text-nexus-text leading-tight">
            {toast.title || defaultTitles[toast.type]}
          </p>
          <p className="text-[13px] text-nexus-muted mt-0.5 leading-snug break-words">
            {toast.message}
          </p>
        </div>
        <IconButton
          label="Dismiss notification"
          size="sm"
          onClick={handleDismiss}
          className="-mt-0.5 -mr-0.5"
        >
          <X className="w-3.5 h-3.5" />
        </IconButton>
      </div>
    </div>
  )
}
