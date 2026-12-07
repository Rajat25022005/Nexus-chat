const AVATAR_PALETTE = [
  "#475569",
  "#2563EB",
  "#0D9488",
  "#7C3AED",
  "#DB2777",
  "#D97706",
  "#059669",
  "#B91C1C",
]

export function getAvatarColor(seed: string): string {
  if (!seed) return AVATAR_PALETTE[0]
  let hash = 0
  for (let i = 0; i < seed.length; i++) {
    hash = seed.charCodeAt(i) + ((hash << 5) - hash)
  }
  return AVATAR_PALETTE[Math.abs(hash) % AVATAR_PALETTE.length]
}

export function getInitials(name?: string): string {
  if (!name) return "?"
  const trimmed = name.trim()
  if (!trimmed) return "?"
  const base = trimmed.includes("@") ? trimmed.split("@")[0] : trimmed
  const parts = base.split(/[\s._-]+/).filter(Boolean)
  if (parts.length >= 2) {
    return (parts[0][0] + parts[1][0]).toUpperCase()
  }
  return base.slice(0, 2).toUpperCase()
}
