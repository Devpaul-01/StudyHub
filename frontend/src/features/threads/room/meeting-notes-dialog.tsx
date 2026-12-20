import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Sparkles } from 'lucide-react'
import { useState } from 'react'
import { QueryBoundary } from '@/components/feedback/query-boundary'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent } from '@/components/ui/dialog'
import { EmptyState } from '@/components/ui/empty-state'
import { Select } from '@/components/ui/select'
import { formatRelativeTime } from '@/lib/format'
import { generateMeetingNotes, getMeetingNotes, meetingNotesKey } from '../api'
import type { MeetingNotes } from '../types'

const RANGES = [
  { value: '50', label: 'Last 50 messages' },
  { value: '100', label: 'Last 100 messages' },
  { value: '250', label: 'Last 250 messages' },
  { value: '500', label: 'Last 500 messages' },
]

const SECTIONS: { key: keyof Omit<MeetingNotes, 'summary'>; title: string }[] = [
  { key: 'topics_discussed', title: 'Topics discussed' },
  { key: 'decisions_made', title: 'Decisions' },
  { key: 'action_items', title: 'Action items' },
  { key: 'open_questions', title: 'Open questions' },
]

function Notes({ notes }: { notes: MeetingNotes }) {
  return (
    <div className="grid gap-3">
      {notes.summary ? <p className="break-words">{notes.summary}</p> : null}
      {SECTIONS.map(({ key, title }) =>
        notes[key]?.length ? (
          <section key={key} className="grid gap-1">
            <h3 className="font-semibold">{title}</h3>
            <ul className="list-disc pl-5 text-sm">{notes[key].map((item, i) => <li key={i} className="break-words">{item}</li>)}</ul>
          </section>
        ) : null,
      )}
    </div>
  )
}

interface Props {
  open: boolean
  onOpenChange: (open: boolean) => void
  threadId: number
}

/** AI-written summaries of a thread's recent messages. */
export function MeetingNotesDialog({ open, onOpenChange, threadId }: Props) {
  const qc = useQueryClient()
  const [range, setRange] = useState('50')
  const query = useQuery({ queryKey: meetingNotesKey(threadId), queryFn: ({ signal }) => getMeetingNotes(threadId, signal), enabled: open })
  const generate = useMutation({
    mutationFn: () => generateMeetingNotes(threadId, Number(range)),
    meta: { successMessage: 'Notes are ready' },
    onSuccess: () => qc.invalidateQueries({ queryKey: meetingNotesKey(threadId) }),
  })

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent title="Meeting notes" description="An AI summary of what was discussed. It needs at least 3 messages." className="max-w-xl">
        <div className="mb-4 flex flex-wrap items-end gap-2">
          <Select aria-label="Messages to summarise" options={RANGES} value={range} onValueChange={setRange} />
          <Button loading={generate.isPending} onClick={() => generate.mutate()}><Sparkles aria-hidden="true" />Generate notes</Button>
        </div>
        <QueryBoundary query={query} isEmpty={(r) => r.length === 0} empty={<EmptyState title="No notes yet" description="Generate notes to capture topics, decisions and action items." />}>
          {(rows) => (
            <ul className="grid gap-4">
              {rows.map((n) => (
                <li key={n.id} className="rounded-md border border-line p-3">
                  <p className="mb-2 text-xs text-muted">{formatRelativeTime(n.created_at)} · last {n.message_count} messages</p>
                  <Notes notes={n.notes_json} />
                </li>
              ))}
            </ul>
          )}
        </QueryBoundary>
      </DialogContent>
    </Dialog>
  )
}
