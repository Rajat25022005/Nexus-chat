export const A2UI_BASIC_CATALOG_ID =
  "https://a2ui.org/specification/v1_0/catalogs/basic/catalog.json"

export type MessageSegment =
  | { type: "markdown"; content: string }
  | { type: "a2ui"; raw: string; isComplete: boolean }

const FENCE_OPEN_RE = /(^|\r?\n)[ \t]*```a2ui[ \t]*\r?\n/i

/**
 * Splits an AI message into ordered markdown and ```a2ui``` segments.
 * Handles both completed fences and unclosed trailing fences during streaming
 * so raw JSON never flashes in the chat UI.
 */
export function splitA2uiSegments(content: string): MessageSegment[] {
  if (!content) return []

  const segments: MessageSegment[] = []
  let remaining = content

  while (remaining.length > 0) {
    const openMatch = FENCE_OPEN_RE.exec(remaining)
    if (!openMatch) {
      if (remaining.trim().length > 0) {
        segments.push({ type: "markdown", content: remaining })
      }
      break
    }

    const leadingNewline = openMatch[1] || ""
    const mdEnd = openMatch.index + leadingNewline.length
    if (mdEnd > 0) {
      const mdPart = remaining.slice(0, mdEnd)
      if (mdPart.trim().length > 0) {
        segments.push({ type: "markdown", content: mdPart })
      }
    }

    const bodyStart = openMatch.index + openMatch[0].length
    const afterOpen = remaining.slice(bodyStart)

    const closeMatch = /(^|\r?\n)[ \t]*```[ \t]*(?=\r?\n|$)/.exec(afterOpen)
    if (!closeMatch) {
      segments.push({
        type: "a2ui",
        raw: afterOpen,
        isComplete: false,
      })
      break
    }

    const rawBlock = afterOpen.slice(0, closeMatch.index)
    segments.push({
      type: "a2ui",
      raw: rawBlock,
      isComplete: true,
    })

    remaining = afterOpen.slice(closeMatch.index + closeMatch[0].length)
    if (remaining.startsWith("\r\n")) {
      remaining = remaining.slice(2)
    } else if (remaining.startsWith("\n")) {
      remaining = remaining.slice(1)
    }
  }

  return segments
}

const KNOWN_ENVELOPE_KEYS = [
  "createSurface",
  "updateComponents",
  "updateDataModel",
  "deleteSurface",
  "surfaceUpdate",
  "dataModelUpdate",
  "beginRendering",
]

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

/**
 * Normalizes minor LLM omissions on v1.0 A2UI envelopes without altering valid fields.
 */
export function normalizeA2uiMessage(rawMsg: Record<string, unknown>): Record<string, unknown> {
  const msg: Record<string, unknown> = { ...rawMsg }

  const isV1Shape =
    "createSurface" in msg ||
    "updateComponents" in msg ||
    "updateDataModel" in msg ||
    "deleteSurface" in msg

  if (isV1Shape && typeof msg.version !== "string") {
    msg.version = "1.0"
  }

  if (isRecord(msg.createSurface)) {
    const cs: Record<string, unknown> = { ...msg.createSurface }
    const catalogId = typeof cs.catalogId === "string" ? cs.catalogId.trim() : ""
    if (!catalogId || catalogId === "basic" || catalogId === "standard") {
      cs.catalogId = A2UI_BASIC_CATALOG_ID
    }
    msg.createSurface = cs
  }

  return msg
}

/**
 * Extracts balanced top-level JSON objects from concatenated or pretty-printed JSON streams.
 */
function extractTopLevelObjects(input: string): Record<string, unknown>[] {
  const results: Record<string, unknown>[] = []
  let depth = 0
  let inString = false
  let escaped = false
  let start = -1

  for (let i = 0; i < input.length; i++) {
    const ch = input[i]
    if (inString) {
      if (escaped) {
        escaped = false
      } else if (ch === "\\") {
        escaped = true
      } else if (ch === '"') {
        inString = false
      }
      continue
    }

    if (ch === '"') {
      inString = true
      continue
    }

    if (ch === "{") {
      if (depth === 0) start = i
      depth++
    } else if (ch === "}") {
      depth--
      if (depth === 0 && start !== -1) {
        const slice = input.slice(start, i + 1)
        start = -1
        try {
          const parsed: unknown = JSON.parse(slice)
          if (isRecord(parsed)) {
            results.push(normalizeA2uiMessage(parsed))
          }
        } catch {
          // Ignore malformed chunk
        }
      } else if (depth < 0) {
        depth = 0
        start = -1
      }
    }
  }

  return results
}

/**
 * Parses an ```a2ui``` block into normalized A2UI protocol messages.
 * Supports:
 * - JSONL (one JSON message per line, preferred for streaming)
 * - JSON array `[ {...}, {...} ]`
 * - Concatenated / pretty-printed multi-line JSON objects
 */
export function parseA2uiMessages(raw: string): Record<string, unknown>[] {
  const trimmed = raw.trim()
  if (!trimmed) return []

  // Fast path: full JSON array or single JSON object
  if (trimmed.startsWith("[") || trimmed.startsWith("{")) {
    try {
      const parsed: unknown = JSON.parse(trimmed)
      if (Array.isArray(parsed)) {
        return parsed.filter(isRecord).map(normalizeA2uiMessage)
      }
      if (isRecord(parsed)) {
        if (Array.isArray(parsed.messages)) {
          return parsed.messages.filter(isRecord).map(normalizeA2uiMessage)
        }
        if (KNOWN_ENVELOPE_KEYS.some((k) => k in parsed)) {
          return [normalizeA2uiMessage(parsed)]
        }
      }
    } catch {
      // Fall through to JSONL / streaming object scanner
    }
  }

  // Try strict JSONL line-by-line first
  const lineResults: Record<string, unknown>[] = []
  const lines = trimmed.split(/\r?\n/)
  for (const line of lines) {
    const clean = line.trim()
    if (!clean || !clean.startsWith("{")) continue
    try {
      const parsed: unknown = JSON.parse(clean)
      if (isRecord(parsed)) {
        lineResults.push(normalizeA2uiMessage(parsed))
      }
    } catch {
      // Might be multi-line pretty-printed JSON; handled below if line pass yields nothing
    }
  }

  if (lineResults.length > 0) {
    return lineResults
  }

  // Fallback: extract complete balanced top-level JSON objects (handles pretty-printed or partial streams)
  return extractTopLevelObjects(trimmed)
}

const UNRESOLVED_TEMPLATE_RE = /^\$\{\/[^}]+\}$/

export function isUnresolvedA2uiTemplate(value: unknown): boolean {
  return typeof value === "string" && UNRESOLVED_TEMPLATE_RE.test(value.trim())
}

function humanizeKey(key: string): string {
  const spaced = key
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/[_-]+/g, " ")
    .trim()
  if (!spaced) return ""
  return spaced.charAt(0).toUpperCase() + spaced.slice(1)
}

function collectReadableEntries(
  obj: Record<string, unknown>,
  entries: { label: string; value: string }[],
  seenLabels: Set<string>
) {
  for (const [rawKey, rawVal] of Object.entries(obj)) {
    if (rawVal === null || rawVal === undefined) continue
    if (isUnresolvedA2uiTemplate(rawVal)) continue

    if (typeof rawVal === "string") {
      const clean = rawVal.trim()
      if (!clean) continue
      const label = humanizeKey(rawKey)
      const dedupeKey = `${label.toLowerCase()}:${clean.toLowerCase()}`
      if (!seenLabels.has(dedupeKey)) {
        seenLabels.add(dedupeKey)
        entries.push({ label, value: clean })
      }
      continue
    }

    if (typeof rawVal === "number" || typeof rawVal === "boolean") {
      const clean = String(rawVal)
      const label = humanizeKey(rawKey)
      const dedupeKey = `${label.toLowerCase()}:${clean.toLowerCase()}`
      if (!seenLabels.has(dedupeKey)) {
        seenLabels.add(dedupeKey)
        entries.push({ label, value: clean })
      }
      continue
    }

    if (Array.isArray(rawVal)) {
      const items = rawVal
        .filter((item) => item !== null && item !== undefined && !isUnresolvedA2uiTemplate(item))
        .map((item) => String(item).trim())
        .filter(Boolean)
      if (items.length === 0) continue
      const clean = items.join(", ")
      const label = humanizeKey(rawKey)
      const dedupeKey = `${label.toLowerCase()}:${clean.toLowerCase()}`
      if (!seenLabels.has(dedupeKey)) {
        seenLabels.add(dedupeKey)
        entries.push({ label, value: clean })
      }
      continue
    }

    if (isRecord(rawVal)) {
      collectReadableEntries(rawVal, entries, seenLabels)
    }
  }
}

/**
 * Turns an A2UI button/form action into a crisp human-readable chat message
 * without raw JSON dumps, unresolved `${/...}` placeholders, or `@ai` prefixes.
 */
export function formatA2uiActionMessage(
  actionName: string,
  context?: Record<string, unknown>,
  userMessage?: string
): string {
  const baseMessage = (userMessage || "").trim()
  const lowerBase = baseMessage.toLowerCase()

  const entries: { label: string; value: string }[] = []
  if (context && isRecord(context)) {
    collectReadableEntries(context, entries, new Set())
  }

  // Skip values already stated verbatim inside userMessage (e.g. "I vote for Monday" + day: "Monday")
  const filteredEntries = baseMessage
    ? entries.filter((e) => !lowerBase.includes(e.value.toLowerCase()))
    : entries

  const detailText = filteredEntries
    .map((e) => (e.label ? `${e.label}: ${e.value}` : e.value))
    .join(" · ")

  if (baseMessage) {
    return detailText ? `${baseMessage} · ${detailText}` : baseMessage
  }

  const cleanAction = humanizeKey(actionName || "Selected")
  return detailText ? `${cleanAction} — ${detailText}` : cleanAction
}

