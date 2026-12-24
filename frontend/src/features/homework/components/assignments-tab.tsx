import { CheckCircle2, MoreHorizontal, Pencil, Play, Plus, Share2, Trash2, Users } from 'lucide-react'
import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { Card, CardBody } from '@/components/ui/card'
import { ConfirmDialog } from '@/components/ui/confirm-dialog'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { EmptyState } from '@/components/ui/empty-state'
import { ErrorState } from '@/components/ui/error-state'
import { Select } from '@/components/ui/select'
import { Skeleton } from '@/components/ui/skeleton'
import { formatDateTime } from '@/lib/format'
import type { AssignmentFilters } from '../api'
import { useAssignmentAction, useAssignments, useDeleteAssignment } from '../hooks/use-homework'
import type { Assignment } from '../types'
import { AssignmentFormDialog } from './assignment-form-dialog'
import { AssignmentStatusBadge, DifficultyBadge, UrgencyBadge } from './badges'
import { HelpersDialog } from './helpers-dialog'

const STATUS_OPTIONS = [
  { value: 'active', label: 'Active' },
  { value: 'completed', label: 'Completed' },
  { value: 'all', label: 'All' },
]
const SORT_OPTIONS = [
  { value: 'priority', label: 'Priority' },
  { value: 'due_date', label: 'Due date' },
  { value: 'created_at', label: 'Newest' },
]

export function AssignmentsTab() {
  const [filters, setFilters] = useState<AssignmentFilters>({ status: 'active', sort: 'priority' })
  const q = useAssignments(filters)
  const action = useAssignmentAction()
  const remove = useDeleteAssignment()
  const [formOpen, setFormOpen] = useState(false)
  const [editing, setEditing] = useState<Assignment>()
  const [deleting, setDeleting] = useState<Assignment>()
  const [helpersFor, setHelpersFor] = useState<Assignment>()

  const openNew = () => { setEditing(undefined); setFormOpen(true) }
  const openEdit = (a: Assignment) => { setEditing(a); setFormOpen(true) }

  return (
    <div className="grid grid-cols-1 gap-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="flex flex-wrap gap-3">
          <Select aria-label="Show" value={filters.status} onValueChange={(v) => setFilters((f) => ({ ...f, status: v as AssignmentFilters['status'] }))} options={STATUS_OPTIONS} />
          <Select aria-label="Sort by" value={filters.sort} onValueChange={(v) => setFilters((f) => ({ ...f, sort: v as AssignmentFilters['sort'] }))} options={SORT_OPTIONS} />
        </div>
        <Button onClick={openNew}><Plus aria-hidden="true" /> New assignment</Button>
      </div>

      {q.isPending ? (
        <div className="grid grid-cols-1 gap-3" aria-busy="true" aria-label="Loading assignments">{[0, 1, 2].map((i) => <Skeleton key={i} className="h-28" />)}</div>
      ) : q.isError ? (
        <ErrorState error={q.error} onRetry={() => void q.refetch()} />
      ) : q.items.length === 0 ? (
        <EmptyState
          title={filters.status === 'completed' ? 'Nothing completed yet' : 'No assignments yet'}
          description="Add what you’re working on and see what’s most urgent."
          action={<Button onClick={openNew}><Plus aria-hidden="true" /> New assignment</Button>}
        />
      ) : (
        <>
          <ul className="grid grid-cols-1 gap-3">
            {q.items.map((a) => (
              <li key={a.id}>
                <AssignmentCard
                  assignment={a}
                  busy={action.isPending && action.variables?.id === a.id}
                  onAction={(act) => action.mutate({ id: a.id, action: act })}
                  onEdit={() => openEdit(a)}
                  onDelete={() => setDeleting(a)}
                  onHelpers={() => setHelpersFor(a)}
                />
              </li>
            ))}
          </ul>
          {q.hasNextPage ? (
            <div className="flex justify-center">
              <Button variant="secondary" loading={q.isFetchingNextPage} onClick={() => void q.fetchNextPage()}>Load more</Button>
            </div>
          ) : null}
        </>
      )}

      <AssignmentFormDialog key={editing?.id ?? 'new'} open={formOpen} onOpenChange={setFormOpen} assignment={editing} />
      <ConfirmDialog
        open={!!deleting}
        onOpenChange={(o) => !o && setDeleting(undefined)}
        title="Delete this assignment?"
        description={deleting?.help_requests_count ? 'Help requests on it will be removed too.' : 'This can’t be undone.'}
        confirmLabel="Delete"
        tone="danger"
        onConfirm={async () => { if (deleting) await remove.mutateAsync(deleting.id) }}
      />
      <HelpersDialog assignment={helpersFor} onClose={() => setHelpersFor(undefined)} />
    </div>
  )
}

interface CardProps {
  assignment: Assignment
  busy: boolean
  onAction: (a: 'mark_complete' | 'start_working' | 'share_for_help' | 'unshare') => void
  onEdit: () => void
  onDelete: () => void
  onHelpers: () => void
}

function AssignmentCard({ assignment: a, busy, onAction, onEdit, onDelete, onHelpers }: CardProps) {
  const done = a.status === 'completed'
  return (
    <Card>
      <CardBody className="grid grid-cols-1 gap-3">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <h3 className="truncate text-base font-bold">{a.title}</h3>
            <p className="text-sm text-muted">
              {a.subject ? `${a.subject} · ` : ''}Due {formatDateTime(a.due_date)}
            </p>
          </div>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="ghost" size="icon" aria-label={`More actions for ${a.title}`}><MoreHorizontal aria-hidden="true" /></Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem onSelect={onEdit}><Pencil aria-hidden="true" /> Edit</DropdownMenuItem>
              {!done ? (
                <DropdownMenuItem onSelect={() => onAction(a.is_shared ? 'unshare' : 'share_for_help')}>
                  <Share2 aria-hidden="true" /> {a.is_shared ? 'Stop asking for help' : 'Ask connections for help'}
                </DropdownMenuItem>
              ) : null}
              {a.is_shared ? <DropdownMenuItem onSelect={onHelpers}><Users aria-hidden="true" /> See helpers</DropdownMenuItem> : null}
              <DropdownMenuSeparator />
              <DropdownMenuItem tone="danger" onSelect={onDelete}><Trash2 aria-hidden="true" /> Delete</DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
        {a.description ? <p className="line-clamp-2 break-words text-sm">{a.description}</p> : null}
        <div className="flex flex-wrap items-center gap-2">
          <AssignmentStatusBadge status={a.status} />
          {done ? null : <UrgencyBadge level={a.urgency_level} />}
          <DifficultyBadge difficulty={a.difficulty} />
          {a.is_shared ? <span className="text-sm text-muted">{a.help_requests_count} {a.help_requests_count === 1 ? 'helper' : 'helpers'}</span> : null}
        </div>
        {done ? null : (
          <div className="flex flex-wrap gap-2">
            {a.status === 'not_started' ? (
              <Button size="sm" variant="secondary" loading={busy} onClick={() => onAction('start_working')}><Play aria-hidden="true" /> Start</Button>
            ) : null}
            <Button size="sm" variant="secondary" loading={busy} onClick={() => onAction('mark_complete')}><CheckCircle2 aria-hidden="true" /> Mark complete</Button>
          </div>
        )}
      </CardBody>
    </Card>
  )
}
