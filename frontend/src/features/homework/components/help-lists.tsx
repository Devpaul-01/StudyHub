import { useState } from 'react'
import { UserLink } from '@/features/profile/public'
import { Button } from '@/components/ui/button'
import { Card, CardBody } from '@/components/ui/card'
import { EmptyState } from '@/components/ui/empty-state'
import { ErrorState } from '@/components/ui/error-state'
import { Select } from '@/components/ui/select'
import { Skeleton } from '@/components/ui/skeleton'
import { formatRelativeTime } from '@/lib/format'
import { useHelping, useMyHelpRequests } from '../hooks/use-homework'
import { useSubmissionParam } from '../hooks/use-submission-param'
import { HELP_STATUSES, type HelpStatus, type Person } from '../types'
import { DifficultyBadge, HelpStatusBadge } from './badges'

type Filter = HelpStatus | 'all'
const OPTIONS = [{ value: 'all', label: 'All' }, ...HELP_STATUSES.map((s) => ({ value: s, label: s.charAt(0).toUpperCase() + s.slice(1) }))]

interface Row {
  id: number
  title: string
  subject: string
  difficulty: string
  status: HelpStatus
  person: Person | null
  note: string
}

function StatusFilter({ value, onChange }: { value: Filter; onChange: (v: Filter) => void }) {
  return <Select aria-label="Status" value={value} onValueChange={(v) => onChange(v as Filter)} options={OPTIONS} />
}

function RowList({ rows, cta }: { rows: Row[]; cta: (r: Row) => string }) {
  const submission = useSubmissionParam()
  return (
    <ul className="grid grid-cols-1 gap-3">
      {rows.map((r) => (
        <li key={r.id}>
          <Card>
            <CardBody className="flex flex-wrap items-center justify-between gap-3">
              <div className="grid min-w-0 gap-1">
                <h3 className="truncate text-base font-bold">{r.title}</h3>
                <p className="text-sm text-muted">{r.subject ? `${r.subject} · ` : ''}{r.note}</p>
                <div className="flex flex-wrap items-center gap-2">
                  <UserLink user={r.person} size="xs" />
                  <DifficultyBadge difficulty={r.difficulty} />
                  <HelpStatusBadge status={r.status} />
                </div>
              </div>
              <Button size="sm" variant="secondary" onClick={() => submission.open(r.id)}>{cta(r)}</Button>
            </CardBody>
          </Card>
        </li>
      ))}
    </ul>
  )
}

const Loading = () => <div className="grid grid-cols-1 gap-3" aria-busy="true" aria-label="Loading"><Skeleton className="h-24" /><Skeleton className="h-24" /></div>

/** Help other students have offered me. */
export function RequestsTab() {
  const [status, setStatus] = useState<Filter>('all')
  const q = useMyHelpRequests(status)
  return (
    <div className="grid grid-cols-1 gap-4">
      <StatusFilter value={status} onChange={setStatus} />
      {q.isPending ? <Loading /> : q.isError ? <ErrorState error={q.error} onRetry={() => void q.refetch()} /> : q.data.help_requests.length === 0 ? (
        <EmptyState title="No help on your assignments yet" description="Share an assignment with your connections and offers show up here." />
      ) : (
        <RowList
          cta={(r) => (r.status === 'submitted' ? 'Review' : 'Open')}
          rows={q.data.help_requests.map((r) => ({ id: r.id, title: r.title, subject: r.subject, difficulty: r.difficulty, status: r.status, person: r.helper, note: `Offered ${formatRelativeTime(r.created_at)}` }))}
        />
      )}
    </div>
  )
}

/** Homework I offered to help with. */
export function HelpingTab() {
  const [status, setStatus] = useState<Filter>('all')
  const q = useHelping(status)
  return (
    <div className="grid grid-cols-1 gap-4">
      <StatusFilter value={status} onChange={setStatus} />
      {q.isPending ? <Loading /> : q.isError ? <ErrorState error={q.error} onRetry={() => void q.refetch()} /> : q.data.helping_with.length === 0 ? (
        <EmptyState title="You’re not helping anyone yet" description="Open the help feed to see what your connections need." />
      ) : (
        <RowList
          cta={(r) => (r.status === 'pending' ? 'Write solution' : 'Open')}
          rows={q.data.helping_with.map((h) => ({ id: h.id, title: h.title, subject: h.subject, difficulty: h.difficulty, status: h.status, person: h.student, note: h.hours_until_due != null && h.hours_until_due >= 0 ? `Due in ${Math.round(h.hours_until_due)}h` : `Started ${formatRelativeTime(h.created_at)}` }))}
        />
      )}
    </div>
  )
}
