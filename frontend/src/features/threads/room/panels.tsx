import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Search, Shield, UserMinus } from 'lucide-react'
import { useState } from 'react'
import { Link } from 'react-router'
import { paths } from '@/app/paths'
import { QueryBoundary } from '@/components/feedback/query-boundary'
import { UserAvatar } from '@/components/ui/avatar'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { ConfirmDialog } from '@/components/ui/confirm-dialog'
import { Dialog, DialogContent } from '@/components/ui/dialog'
import { EmptyState } from '@/components/ui/empty-state'
import { Input } from '@/components/ui/input'
import { formatRelativeTime } from '@/lib/format'
import { getPinned, getThreadMembers, membersKey, pinnedKey, removeThreadMember, searchKey, searchThreadMessages, setMemberRole, threadDetailKey } from '../api'
import type { ThreadMemberRow, ThreadRole } from '../types'

interface DialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  threadId: number
}

export function MembersDialog({ open, onOpenChange, threadId, myRole, myId }: DialogProps & { myRole: ThreadRole; myId: number }) {
  const qc = useQueryClient()
  const query = useQuery({ queryKey: membersKey(threadId), queryFn: ({ signal }) => getThreadMembers(threadId, signal), enabled: open })
  const [removing, setRemoving] = useState<ThreadMemberRow | null>(null)
  const refresh = () => {
    void qc.invalidateQueries({ queryKey: membersKey(threadId) })
    void qc.invalidateQueries({ queryKey: threadDetailKey(threadId) })
  }
  const role = useMutation({
    mutationFn: ({ userId, next }: { userId: number; next: 'member' | 'moderator' }) => setMemberRole(threadId, userId, next),
    meta: { successMessage: 'Role updated' },
    onSettled: refresh,
  })
  const remove = useMutation({ mutationFn: (userId: number) => removeThreadMember(threadId, userId), meta: { successMessage: 'Member removed' }, onSettled: refresh })

  // The server decides in the end; these rules only decide which buttons to offer.
  const canRemove = (m: ThreadMemberRow) => m.id !== myId && m.role !== 'creator' && (myRole === 'creator' || (myRole === 'moderator' && m.role === 'member'))

  return (
    <>
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent title="Members" className="max-w-lg">
          <QueryBoundary query={query}>
            {(members) => (
              <ul className="grid gap-2">
                {members.map((m) => (
                  <li key={m.id} className="flex items-center gap-3">
                    <span className="relative shrink-0">
                      <UserAvatar name={m.name} src={m.avatar} size="md" />
                      {m.online ? <span className="absolute right-0 bottom-0 size-3 rounded-full border-2 border-surface bg-success"><span className="sr-only">Online</span></span> : null}
                    </span>
                    <div className="grid min-w-0 flex-1">
                      <Link to={paths.profile(m.username)} className="truncate font-bold hover:underline">{m.name}</Link>
                      <span className="text-sm text-muted">@{m.username}</span>
                    </div>
                    {m.role !== 'member' ? <Badge tone={m.role === 'creator' ? 'primary' : 'neutral'}>{m.role === 'creator' ? 'Owner' : 'Moderator'}</Badge> : null}
                    {myRole === 'creator' && m.role !== 'creator' ? (
                      <Button size="sm" variant="secondary" aria-label={`${m.role === 'moderator' ? 'Remove moderator role from' : 'Make moderator'} ${m.name}`} loading={role.isPending && role.variables?.userId === m.id} onClick={() => role.mutate({ userId: m.id, next: m.role === 'moderator' ? 'member' : 'moderator' })}>
                        <Shield aria-hidden="true" />{m.role === 'moderator' ? 'Demote' : 'Make moderator'}
                      </Button>
                    ) : null}
                    {canRemove(m) ? <Button size="sm" variant="ghost" aria-label={`Remove ${m.name}`} onClick={() => setRemoving(m)}><UserMinus aria-hidden="true" /></Button> : null}
                  </li>
                ))}
              </ul>
            )}
          </QueryBoundary>
        </DialogContent>
      </Dialog>
      <ConfirmDialog
        open={removing !== null}
        onOpenChange={(o) => !o && setRemoving(null)}
        title={`Remove ${removing?.name ?? 'this member'}?`}
        description="They lose access to the thread and its messages. They can ask to join again later."
        confirmLabel="Remove"
        tone="danger"
        onConfirm={async () => { if (removing) await remove.mutateAsync(removing.id) }}
      />
    </>
  )
}

export function PinnedDialog({ open, onOpenChange, threadId }: DialogProps) {
  const query = useQuery({ queryKey: pinnedKey(threadId), queryFn: ({ signal }) => getPinned(threadId, signal), enabled: open })
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent title="Pinned messages" className="max-w-lg">
        <QueryBoundary query={query} isEmpty={(r) => r.length === 0} empty={<EmptyState title="Nothing pinned" description="Moderators can pin up to 5 important messages." />}>
          {(rows) => (
            <ul className="grid gap-3">
              {rows.map((p) => (
                <li key={p.id} className="rounded-md border border-line p-3">
                  <p className="text-sm font-semibold">{p.sender.name} <span className="font-normal text-muted">· {formatRelativeTime(p.sent_at)}</span></p>
                  <p className="break-words whitespace-pre-wrap">{p.text_content || 'Attachment'}</p>
                  {p.pinned_by ? <p className="mt-1 text-xs text-muted">Pinned by {p.pinned_by.name}</p> : null}
                </li>
              ))}
            </ul>
          )}
        </QueryBoundary>
      </DialogContent>
    </Dialog>
  )
}

export function SearchDialog({ open, onOpenChange, threadId }: DialogProps) {
  const [draft, setDraft] = useState('')
  const [term, setTerm] = useState('')
  const query = useQuery({ queryKey: searchKey(threadId, term), queryFn: ({ signal }) => searchThreadMessages(threadId, term, signal), enabled: open && term.length >= 2 })
  const submit = () => setTerm(draft.trim())
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent title="Search this thread" className="max-w-lg">
        <form onSubmit={(e) => { e.preventDefault(); submit() }} className="flex gap-2" role="search">
          <Input aria-label="Search messages" placeholder="At least 2 characters" value={draft} onChange={(e) => setDraft(e.target.value)} />
          <Button type="submit" disabled={draft.trim().length < 2}><Search aria-hidden="true" />Search</Button>
        </form>
        <div className="mt-4" aria-live="polite">
          {term.length >= 2 ? (
            <QueryBoundary query={query} isEmpty={(r) => r.length === 0} empty={<EmptyState title="No matches" description={`Nothing in this thread mentions "${term}".`} />}>
              {(rows) => (
                <ul className="grid gap-3">
                  {rows.map((r) => (
                    <li key={r.id} className="rounded-md border border-line p-3">
                      <p className="text-sm font-semibold">{r.sender.name} <span className="font-normal text-muted">· {formatRelativeTime(r.sent_at)}</span></p>
                      <p className="break-words whitespace-pre-wrap">{r.text_content}</p>
                    </li>
                  ))}
                </ul>
              )}
            </QueryBoundary>
          ) : null}
        </div>
      </DialogContent>
    </Dialog>
  )
}
