import { useMemo, useCallback, useState } from "react"
import { Copy, Check } from "lucide-react"
import Modal from "./Modal"
import NexusAvatar from "./ui/NexusAvatar"
import NexusButton from "./ui/NexusButton"
import NexusBadge from "./ui/NexusBadge"
import { useAuthStore } from "../stores/authStore"
import { decodeToken } from "../lib/token"
import type { Group } from "../types"

type Props = {
  isOpen: boolean
  onClose: () => void
  group: Group
  currentUserEmail: string
  currentUserId?: string
  onLeave: (groupId: string) => void
  onRemoveMember: (groupId: string, email: string) => void
}

export default function GroupDetailsModal({
  isOpen,
  onClose,
  group,
  currentUserEmail,
  currentUserId: propUserId,
  onLeave,
  onRemoveMember,
}: Props) {
  const { token } = useAuthStore()
  const [copied, setCopied] = useState(false)

  const currentUserId = useMemo(() => {
    if (propUserId) return propUserId
    const decoded = decodeToken(token)
    return decoded?.user_id || decoded?.sub || ""
  }, [propUserId, token])

  const isOwner = Boolean(
    (group.owner_id && currentUserId && group.owner_id === currentUserId) ||
      (group.user_id &&
        (group.user_id === currentUserEmail || (currentUserId && group.user_id === currentUserId)))
  )
  const isPersonal = group.id.startsWith("personal_")

  const checkIsMemberOwner = useCallback(
    (memberEmail: string) => {
      if (
        group.user_id &&
        (group.user_id === memberEmail ||
          (currentUserId && group.user_id === currentUserId && memberEmail === currentUserEmail))
      ) {
        return true
      }
      if (
        group.owner_id &&
        currentUserId &&
        group.owner_id === currentUserId &&
        memberEmail === currentUserEmail
      ) {
        return true
      }
      return false
    },
    [group.owner_id, group.user_id, currentUserId, currentUserEmail]
  )

  const handleCopyInvite = useCallback(() => {
    if (!group.invite_code) return
    navigator.clipboard.writeText(group.invite_code)
    setCopied(true)
    setTimeout(() => setCopied(false), 1500)
  }, [group.invite_code])

  return (
    <Modal isOpen={isOpen} onClose={onClose} title="Group Details" size="md">
      <div className="flex flex-col gap-5">
        {/* Group header */}
        <div className="p-4 rounded-lg border border-nexus-border bg-nexus-surface space-y-3">
          <div className="flex items-center justify-between gap-3">
            <h3 className="text-[15px] font-semibold text-nexus-text truncate">{group.name}</h3>
            {!isPersonal && !isOwner && (
              <NexusButton
                variant="danger"
                size="sm"
                aria-label={`Exit group ${group.name}`}
                onClick={() => {
                  onLeave(group.id)
                  onClose()
                }}
              >
                Exit Group
              </NexusButton>
            )}
            {isOwner && !isPersonal && <NexusBadge variant="outline">Owner</NexusBadge>}
          </div>

          {group.invite_code && (
            <button
              type="button"
              aria-label={`Copy invite code ${group.invite_code}`}
              className="w-full flex items-center gap-2 rounded-md bg-nexus-card border border-nexus-border px-3 py-2 cursor-pointer hover:bg-nexus-hover transition-colors text-left"
              onClick={handleCopyInvite}
              title="Click to copy invite code"
            >
              <span className="text-xs text-nexus-muted">Invite code</span>
              <span className="text-[13px] font-mono font-semibold text-nexus-text tabular-nums">
                {group.invite_code}
              </span>
              {copied ? (
                <Check className="w-3.5 h-3.5 text-nexus-success ml-auto" aria-hidden="true" />
              ) : (
                <Copy className="w-3.5 h-3.5 text-nexus-muted ml-auto" aria-hidden="true" />
              )}
            </button>
          )}
        </div>

        {/* Members */}
        <div>
          <h4 className="nx-section-label mb-2 tabular-nums">
            Members · {(group.members || []).length}
          </h4>
          <div className="max-h-56 overflow-y-auto space-y-0.5 scrollbar-thin">
            {(group.members || []).map((member) => (
              <div
                key={member}
                className="flex items-center justify-between h-12 px-2 rounded-md hover:bg-nexus-hover transition-colors group/member gap-2"
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  <NexusAvatar name={member} size="sm" />
                  <div className="flex items-center gap-2 min-w-0">
                    <span
                      className={`text-[13px] truncate ${
                        member === currentUserEmail
                          ? "font-medium text-nexus-text"
                          : "text-nexus-text"
                      }`}
                    >
                      {member === currentUserEmail ? `${member} (You)` : member}
                    </span>
                    {checkIsMemberOwner(member) && <NexusBadge variant="outline">Owner</NexusBadge>}
                  </div>
                </div>
                {isOwner && member !== currentUserEmail && (
                  <NexusButton
                    variant="ghost"
                    size="sm"
                    aria-label={`Remove member ${member}`}
                    onClick={() => onRemoveMember(group.id, member)}
                    className="opacity-0 group-hover/member:opacity-100 focus-visible:opacity-100 text-nexus-danger hover:text-nexus-danger hover:bg-nexus-danger/10"
                  >
                    Remove
                  </NexusButton>
                )}
              </div>
            ))}
          </div>
        </div>
      </div>
    </Modal>
  )
}
