import { Component, memo, useEffect, useMemo, useRef, useState } from "react"
import type { ErrorInfo, ReactNode } from "react"
import {
  MessageProcessor,
  RELAXED_VALIDATION,
  type ActionPayload,
  type ProcessableMessage,
  type SurfaceModel,
} from "@a2ui/web_core"
import { basicCatalog, injectBasicCatalogStyles, setMarkdownRenderer } from "@a2ui/web_core/catalogs/basic/v1"
import { renderMarkdown } from "@a2ui/markdown-it"
import { A2uiSurface, type ReactCatalogComponent } from "@a2ui/react"
import { Sparkles, Check, AlertCircle, ChevronDown } from "lucide-react"
import { parseA2uiMessages, isUnresolvedA2uiTemplate } from "../lib/a2ui"
import { useThemeStore } from "../stores/themeStore"

let a2uiRuntimeInitialized = false

function ensureA2uiRuntime() {
  if (a2uiRuntimeInitialized || typeof document === "undefined") return
  a2uiRuntimeInitialized = true
  try {
    injectBasicCatalogStyles()
    setMarkdownRenderer(renderMarkdown)
  } catch (err) {
    console.warn("[A2UI] Failed to initialize styles/markdown renderer:", err)
  }
}

interface ErrorBoundaryProps {
  fallback: ReactNode
  children: ReactNode
}

interface ErrorBoundaryState {
  hasError: boolean
}

class A2uiErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state: ErrorBoundaryState = { hasError: false }

  static getDerivedStateFromError(): ErrorBoundaryState {
    return { hasError: true }
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.warn("[A2UI] Surface render error:", error, info)
  }

  render() {
    if (this.state.hasError) {
      return this.props.fallback
    }
    return this.props.children
  }
}

export interface A2uiActionCallback {
  (actionName: string, context?: Record<string, unknown>, userMessage?: string): void
}

interface Props {
  raw: string
  isStreaming?: boolean
  onAction?: A2uiActionCallback
}

function isNonEmptyPlainObject(value: unknown): value is Record<string, unknown> {
  return (
    typeof value === "object" &&
    value !== null &&
    !Array.isArray(value) &&
    Object.keys(value as Record<string, unknown>).length > 0
  )
}

function RawPayloadFallback({ raw, error }: { raw: string; error?: string | null }) {
  return (
    <div className="my-2 rounded-xl border border-nexus-border bg-nexus-surface/60 px-3.5 py-2.5 text-xs text-nexus-muted">
      <div className="flex items-center gap-1.5 text-nexus-text font-medium">
        <AlertCircle className="w-3.5 h-3.5 text-nexus-warning shrink-0" />
        <span>Interactive UI could not be rendered</span>
      </div>
      {error && <p className="mt-1 text-[11px] text-nexus-muted">{error}</p>}
      <details className="mt-2">
        <summary className="cursor-pointer select-none inline-flex items-center gap-1 text-[11px] hover:text-nexus-text">
          <ChevronDown className="w-3 h-3" />
          <span>View raw A2UI payload</span>
        </summary>
        <pre className="mt-1.5 max-h-48 overflow-auto rounded-md bg-nexus-bg p-2 font-mono text-[11px] text-nexus-muted whitespace-pre-wrap break-all">
          {raw.trim()}
        </pre>
      </details>
    </div>
  )
}

const A2uiMessageBlock = memo(function A2uiMessageBlock({
  raw,
  isStreaming = false,
  onAction,
}: Props) {
  const resolvedTheme = useThemeStore((s) => s.resolvedTheme)
  const [sentActionLabel, setSentActionLabel] = useState<string | null>(null)
  const sentTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const onActionRef = useRef(onAction)

  useEffect(() => {
    onActionRef.current = onAction
  }, [onAction])

  useEffect(() => {
    ensureA2uiRuntime()
    return () => {
      if (sentTimerRef.current) clearTimeout(sentTimerRef.current)
    }
  }, [])

  const parsedMessages = useMemo(() => parseA2uiMessages(raw), [raw])
  const parsedKey = useMemo(() => JSON.stringify(parsedMessages), [parsedMessages])

  const { processor, surfaces, firstError } = useMemo(() => {
    const msgs: Record<string, unknown>[] = parsedKey ? JSON.parse(parsedKey) : []
    if (msgs.length === 0) {
      return {
        processor: null as MessageProcessor<ReactCatalogComponent> | null,
        surfaces: [] as SurfaceModel<ReactCatalogComponent>[],
        firstError: null as string | null,
      }
    }

    const proc = new MessageProcessor<ReactCatalogComponent>(
      [basicCatalog as unknown as import("@a2ui/web_core").Catalog<ReactCatalogComponent>],
      undefined,
      {
        version: "1.0",
        validationConfig: RELAXED_VALIDATION,
        reportErrorsOnly: true,
      }
    )

    const errors = proc.processMessagesWithErrors(msgs as unknown as ProcessableMessage[])
    const activeSurfaces = Array.from(proc.getSurfaces().values()).filter(
      (s) => s.componentsModel.size > 0 && s.componentsModel.has(s.rootId)
    )

    const errMsg =
      errors.length > 0
        ? errors
            .map((e) => {
              const body = e.error as { message?: string } | undefined
              return body?.message || "Invalid A2UI payload"
            })
            .join("; ")
        : null

    return {
      processor: proc,
      surfaces: activeSurfaces,
      firstError: errMsg,
    }
  }, [parsedKey])

  useEffect(() => {
    if (surfaces.length === 0) return

    const subscriptions = surfaces.map((surface) =>
      surface.onAction.subscribe((action: ActionPayload) => {
        const mergedContext: Record<string, unknown> = {}
        for (const [k, v] of Object.entries(action.context || {})) {
          if (!isUnresolvedA2uiTemplate(v)) {
            mergedContext[k] = v
          }
        }

        // Include current dataModel values if the surface holds form inputs and context didn't duplicate them
        try {
          const rootData = surface.dataModel?.get("/")
          if (isNonEmptyPlainObject(rootData)) {
            for (const [k, v] of Object.entries(rootData)) {
              if (!(k in mergedContext) && !isUnresolvedA2uiTemplate(v)) {
                mergedContext[k] = v
              }
            }
          }
        } catch {
          // Ignore data model lookup issues
        }

        if (onActionRef.current) {
          onActionRef.current(action.name, mergedContext, action.userMessage)
          setSentActionLabel(action.userMessage || action.name)
          if (sentTimerRef.current) clearTimeout(sentTimerRef.current)
          sentTimerRef.current = setTimeout(() => setSentActionLabel(null), 2200)
        }
      })
    )

    return () => {
      for (const sub of subscriptions) {
        sub.unsubscribe()
      }
    }
  }, [surfaces])

  useEffect(() => {
    return () => {
      processor?.dispose()
    }
  }, [processor])

  if (surfaces.length === 0) {
    if (isStreaming) {
      return (
        <div
          className="my-2 flex items-center gap-2.5 rounded-xl border border-nexus-border bg-nexus-surface/70 px-4 py-3 text-xs text-nexus-muted"
          role="status"
          aria-live="polite"
        >
          <span className="h-3.5 w-3.5 rounded-full border-2 border-nexus-primary border-t-transparent animate-spin shrink-0" />
          <Sparkles className="w-3.5 h-3.5 text-nexus-accent shrink-0" />
          <span>Building interactive interface…</span>
        </div>
      )
    }

    return <RawPayloadFallback raw={raw} error={firstError} />
  }

  return (
    <div
      className={`nexus-a2ui-surface ${
        resolvedTheme === "light" ? "a2ui-light" : "a2ui-dark"
      } my-2.5 rounded-xl border border-nexus-border bg-nexus-card/90 p-3.5 shadow-sm`}
    >
      <div className="flex items-center justify-between gap-2 mb-2.5 pb-2 border-b border-nexus-border/60">
        <div className="inline-flex items-center gap-1.5 text-[11px] font-medium uppercase tracking-wide text-nexus-muted">
          <Sparkles className="w-3 h-3 text-nexus-accent" />
          <span>Interactive UI</span>
        </div>
        {sentActionLabel && (
          <span className="inline-flex items-center gap-1 rounded-full bg-nexus-success/15 px-2 py-0.5 text-[11px] font-medium text-nexus-success">
            <Check className="w-3 h-3" />
            <span>Sent</span>
          </span>
        )}
      </div>

      <A2uiErrorBoundary fallback={<RawPayloadFallback raw={raw} error={firstError} />}>
        <div className="flex flex-col gap-3">
          {surfaces.map((surface) => (
            <A2uiSurface key={surface.id} surface={surface} />
          ))}
        </div>
      </A2uiErrorBoundary>
    </div>
  )
})

export default A2uiMessageBlock
