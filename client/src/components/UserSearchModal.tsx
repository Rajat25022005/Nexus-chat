import { useState, useEffect, useCallback, useRef } from "react"
import { Search, X, MessageSquare, Mail, Phone, Loader2 } from "lucide-react"
import { searchUsers, type UserSearchResponseItem } from "../api/discovery"
import { getImageUrl } from "../api/config"
import Modal from "./Modal"
import NexusInput from "./ui/NexusInput"
import NexusAvatar from "./ui/NexusAvatar"
import NexusButton from "./ui/NexusButton"
import IconButton from "./ui/IconButton"

type Props = {
  isOpen: boolean
  onClose: () => void
  onSelectUser: (user: UserSearchResponseItem) => void
}

export default function UserSearchModal({ isOpen, onClose, onSelectUser }: Props) {
  const [query, setQuery] = useState("")
  const [results, setResults] = useState<UserSearchResponseItem[]>([])
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [hasSearched, setHasSearched] = useState(false)
  const inputRef = useRef<HTMLInputElement>(null)

  const handleClose = useCallback(() => {
    setQuery("")
    setResults([])
    setError(null)
    setHasSearched(false)
    onClose()
  }, [onClose])

  useEffect(() => {
    if (!isOpen) return
    const timer = setTimeout(() => inputRef.current?.focus(), 30)
    return () => clearTimeout(timer)
  }, [isOpen])

  // Debounced search (300ms)
  useEffect(() => {
    const trimmed = query.trim()
    if (trimmed.length < 3) {
      return
    }

    const timer = setTimeout(async () => {
      setLoading(true)
      setError(null)
      try {
        const users = await searchUsers(trimmed)
        setResults(users)
        setHasSearched(true)
      } catch (err: unknown) {
        console.error("Search failed", err)
        setError("Failed to search users. Please try again.")
        setResults([])
      } finally {
        setLoading(false)
      }
    }, 300)

    return () => clearTimeout(timer)
  }, [query])

  const handleQueryChange = (val: string) => {
    setQuery(val)
    if (val.trim().length < 3) {
      setResults([])
      setLoading(false)
      setError(null)
      setHasSearched(false)
    }
  }

  return (
    <Modal isOpen={isOpen} onClose={handleClose} title="New Direct Message" size="md">
      <div className="space-y-4">
        <div>
          <p className="text-xs text-nexus-muted mb-3">
            Search people by username, email, or phone number
          </p>
          <NexusInput
            ref={inputRef}
            autoFocus
            type="text"
            value={query}
            onChange={(e) => handleQueryChange(e.target.value)}
            placeholder="Search username, email or phone..."
            aria-label="Search users"
            icon={<Search className="w-4 h-4" />}
            rightElement={
              loading ? (
                <Loader2 className="w-4 h-4 text-nexus-muted animate-spin" />
              ) : query ? (
                <IconButton
                  label="Clear search"
                  size="sm"
                  onClick={() => handleQueryChange("")}
                  className="h-6 w-6"
                >
                  <X className="w-3.5 h-3.5" />
                </IconButton>
              ) : undefined
            }
          />
          {query.trim().length > 0 && query.trim().length < 3 && (
            <p className="text-xs text-nexus-muted mt-2">
              Type at least 3 characters to search (use + for international phone numbers)
            </p>
          )}
        </div>

        {/* Results list */}
        <div className="max-h-72 overflow-y-auto space-y-1 scrollbar-thin min-h-[180px] border-t border-nexus-border pt-3">
          {error && (
            <div className="p-3 text-xs text-nexus-danger bg-nexus-danger/5 border border-nexus-danger/20 rounded-md text-center">
              {error}
            </div>
          )}

          {!error && !loading && hasSearched && results.length === 0 && (
            <div className="text-center py-8 px-4">
              <p className="text-[13px] font-medium text-nexus-text">No users found</p>
              <p className="text-xs text-nexus-muted mt-1">
                Try searching with an exact email, verified phone, or username
              </p>
            </div>
          )}

          {!hasSearched && !loading && (
            <div className="text-center py-8 px-4">
              <p className="text-[13px] text-nexus-muted">
                Search to start a direct conversation with anyone on Nexus
              </p>
            </div>
          )}

          {results.map((user) => {
            const maskedPhone = user.phone_number_masked || user.phone_masked
            return (
              <div
                key={user.id}
                onClick={() => {
                  onSelectUser(user)
                  handleClose()
                }}
                className="flex items-center justify-between h-12 px-2 rounded-md hover:bg-nexus-hover cursor-pointer transition-colors gap-3"
              >
                <div className="flex items-center gap-2.5 min-w-0 flex-1">
                  <NexusAvatar
                    src={user.avatar_url ? getImageUrl(user.avatar_url) : undefined}
                    name={user.display_name || user.username}
                    size="sm"
                  />

                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <span className="text-[13px] font-medium text-nexus-text truncate">
                        {user.display_name}
                      </span>
                      {user.username && (
                        <span className="text-xs text-nexus-muted font-mono truncate">
                          @{user.username}
                        </span>
                      )}
                    </div>
                    {(user.email_masked || maskedPhone) && (
                      <div className="flex items-center gap-3 text-[11px] text-nexus-muted">
                        {user.email_masked && (
                          <span className="flex items-center gap-1 truncate">
                            <Mail className="w-3 h-3 shrink-0" />
                            <span className="truncate">{user.email_masked}</span>
                          </span>
                        )}
                        {maskedPhone && (
                          <span className="flex items-center gap-1 truncate">
                            <Phone className="w-3 h-3 shrink-0" />
                            <span className="truncate">{maskedPhone}</span>
                          </span>
                        )}
                      </div>
                    )}
                  </div>
                </div>

                <NexusButton
                  variant="secondary"
                  size="sm"
                  aria-label={`Chat with ${user.display_name}`}
                  className="shrink-0"
                >
                  <MessageSquare className="w-3.5 h-3.5" />
                  <span>Chat</span>
                </NexusButton>
              </div>
            )
          })}
        </div>
      </div>
    </Modal>
  )
}
