import { Ban, MoreHorizontal, NotebookPen, UserMinus } from 'lucide-react'
import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { ConfirmDialog } from '@/components/ui/confirm-dialog'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { MessageButton } from '@/features/messages/public'
import { useBlockUser, useRemoveConnection } from '../hooks/use-connection-actions'
import type { ConnectionRow } from '../types'
import { NotesDialog } from './notes-dialog'
import { PersonCard } from './person-card'

export function ConnectionCard({ row }: { row: ConnectionRow }) {
  const [confirm, setConfirm] = useState<'remove' | 'block' | null>(null)
  const [notes, setNotes] = useState(false)
  const remove = useRemoveConnection()
  const block = useBlockUser()
  const { user } = row
  const subjects = [...(row.onboarding_details?.strong_subjects ?? []), ...(row.onboarding_details?.subjects ?? [])]

  return (
    <>
      <PersonCard
        user={user}
        chips={[...new Set(subjects)].slice(0, 4)}
        detail={row.shared_threads ? `${row.shared_threads} shared ${row.shared_threads === 1 ? 'thread' : 'threads'}` : undefined}
        aside={
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="ghost" size="icon" aria-label={`More actions for ${user.name}`}>
                <MoreHorizontal aria-hidden="true" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem onSelect={() => setNotes(true)}><NotebookPen aria-hidden="true" />Private notes</DropdownMenuItem>
              <DropdownMenuItem onSelect={() => setConfirm('remove')}><UserMinus aria-hidden="true" />Remove connection</DropdownMenuItem>
              <DropdownMenuItem tone="danger" onSelect={() => setConfirm('block')}><Ban aria-hidden="true" />Block</DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        }
        actions={<MessageButton userId={user.id} />}
      >
        {row.suggestion ? <p className="text-sm text-muted">{row.suggestion}</p> : null}
      </PersonCard>

      <NotesDialog open={notes} onOpenChange={setNotes} connectionId={row.id} name={user.name} />
      <ConfirmDialog
        open={confirm === 'remove'}
        onOpenChange={(o) => !o && setConfirm(null)}
        title={`Remove ${user.name}?`}
        description="You will no longer be connected. You can send a new request later."
        confirmLabel="Remove"
        tone="danger"
        onConfirm={async () => { await remove.mutateAsync(user.id) }}
      />
      <ConfirmDialog
        open={confirm === 'block'}
        onOpenChange={(o) => !o && setConfirm(null)}
        title={`Block ${user.name}?`}
        description="They will be removed from your connections and won't be able to message you or send requests. You can unblock them from the Blocked tab."
        confirmLabel="Block"
        tone="danger"
        onConfirm={async () => { await block.mutateAsync(user.id) }}
      />
    </>
  )
}
