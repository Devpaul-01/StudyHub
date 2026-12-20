import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { QueryBoundary } from '@/components/feedback/query-boundary'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent } from '@/components/ui/dialog'
import { Field } from '@/components/ui/field'
import { Textarea } from '@/components/ui/input'
import { connectionListKeys, getConnectionNotes, updateConnectionNotes } from '../api'

const NOTES_MAX = 500 // clean_user_text(..., 500) on the server

interface Props {
  open: boolean
  onOpenChange: (open: boolean) => void
  connectionId: number
  name: string
}

/** Private notes about one connection. Only you can see them. */
export function NotesDialog({ open, onOpenChange, connectionId, name }: Props) {
  const query = useQuery({ queryKey: connectionListKeys.notes(connectionId), queryFn: ({ signal }) => getConnectionNotes(connectionId, signal), enabled: open })
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent title={`Notes about ${name}`} description="Private: only you can see these." className="max-w-lg">
        <QueryBoundary query={query}>
          {(data) => <NotesForm connectionId={connectionId} initial={data.notes ?? ''} onDone={() => onOpenChange(false)} />}
        </QueryBoundary>
      </DialogContent>
    </Dialog>
  )
}

function NotesForm({ connectionId, initial, onDone }: { connectionId: number; initial: string; onDone: () => void }) {
  const qc = useQueryClient()
  const [text, setText] = useState(initial)
  const save = useMutation({
    mutationFn: () => updateConnectionNotes(connectionId, text.trim()),
    meta: { successMessage: 'Notes saved' },
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: connectionListKeys.notes(connectionId) })
      onDone()
    },
  })
  return (
    <div className="grid gap-3">
      <Field label="Notes" hint={`${text.length}/${NOTES_MAX}`}>
        <Textarea rows={6} maxLength={NOTES_MAX} value={text} onChange={(e) => setText(e.target.value)} />
      </Field>
      <div className="flex justify-end gap-2">
        <Button variant="secondary" onClick={onDone}>Cancel</Button>
        <Button loading={save.isPending} disabled={text.trim() === initial.trim()} onClick={() => save.mutate()}>Save notes</Button>
      </div>
    </div>
  )
}
