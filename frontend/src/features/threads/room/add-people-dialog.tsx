import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { toast } from 'sonner'
import { QueryBoundary } from '@/components/feedback/query-boundary'
import { UserAvatar } from '@/components/ui/avatar'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Dialog, DialogContent } from '@/components/ui/dialog'
import { EmptyState } from '@/components/ui/empty-state'
import { addThreadMembers, connectionsForInvite, inviteCandidatesKey, membersKey, threadDetailKey, threadKeys } from '../api'

const MAX_AT_ONCE = 10 // the server's limit per request

interface Props {
  open: boolean
  onOpenChange: (open: boolean) => void
  threadId: number
  /** Ids already in the thread, so they are not offered. */
  memberIds: number[]
}

/** Add your connections to the thread straight away (moderators and the owner). */
export function AddPeopleDialog({ open, onOpenChange, threadId, memberIds }: Props) {
  const qc = useQueryClient()
  const [picked, setPicked] = useState<number[]>([])
  const connections = useQuery({ queryKey: inviteCandidatesKey(), queryFn: ({ signal }) => connectionsForInvite(signal), enabled: open, staleTime: 60_000 })
  const add = useMutation({
    mutationFn: () => addThreadMembers(threadId, picked),
    onSuccess: async (result) => {
      const added = result?.added.length ?? 0
      const skipped = result?.skipped.length ?? 0
      toast.success(`${added} added${skipped ? `, ${skipped} skipped` : ''}`)
      setPicked([])
      onOpenChange(false)
      await Promise.all([qc.invalidateQueries({ queryKey: membersKey(threadId) }), qc.invalidateQueries({ queryKey: threadDetailKey(threadId) }), qc.invalidateQueries({ queryKey: threadKeys.sub('mine') })])
    },
  })

  const toggle = (id: number, on: boolean) => setPicked((prev) => (on ? [...prev, id] : prev.filter((x) => x !== id)))

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        title="Add people"
        description="They join right away and are notified. You can add up to 10 at a time."
        footer={
          <>
            <Button variant="secondary" onClick={() => onOpenChange(false)}>Cancel</Button>
            <Button loading={add.isPending} disabled={picked.length === 0} onClick={() => add.mutate()}>Add {picked.length > 0 ? picked.length : ''}</Button>
          </>
        }
      >
        <QueryBoundary query={{ ...connections, data: connections.data?.filter((c) => !memberIds.includes(c.id)) }} isEmpty={(r) => r.length === 0} empty={<EmptyState title="Nobody to add" description="All your connections are already here, or you have none yet." />}>
          {(rows) => (
            <ul className="grid max-h-72 gap-1 overflow-y-auto">
              {rows.map((c) => {
                const checked = picked.includes(c.id)
                return (
                  <li key={c.id}>
                    <label className="flex items-center gap-3 rounded-md p-2 hover:bg-sunken">
                      <Checkbox checked={checked} disabled={!checked && picked.length >= MAX_AT_ONCE} onCheckedChange={(next) => toggle(c.id, next === true)} />
                      <UserAvatar name={c.name} src={c.avatar} size="sm" />
                      <span className="min-w-0 truncate">{c.name} <span className="text-muted">@{c.username}</span></span>
                    </label>
                  </li>
                )
              })}
            </ul>
          )}
        </QueryBoundary>
      </DialogContent>
    </Dialog>
  )
}
