import { UserLink } from '@/features/profile/public'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent } from '@/components/ui/dialog'
import { ErrorState } from '@/components/ui/error-state'
import { Skeleton } from '@/components/ui/skeleton'
import { formatRelativeTime } from '@/lib/format'
import { useAssignmentHelpers } from '../hooks/use-homework'
import { useSubmissionParam } from '../hooks/use-submission-param'
import type { Assignment } from '../types'
import { HelpStatusBadge } from './badges'

/** Who has offered to help with one of your shared assignments. */
export function HelpersDialog({ assignment, onClose }: { assignment: Assignment | undefined; onClose: () => void }) {
  const q = useAssignmentHelpers(assignment?.id)
  const submission = useSubmissionParam()
  return (
    <Dialog open={!!assignment} onOpenChange={(o) => !o && onClose()}>
      <DialogContent title="Helpers" description={assignment?.title}>
        <div className="overflow-y-auto px-5 pb-5">
          {q.isPending ? (
            <Skeleton className="h-20" />
          ) : q.isError ? (
            <ErrorState compact error={q.error} onRetry={() => void q.refetch()} />
          ) : q.data.helpers.length === 0 ? (
            <p className="text-sm text-muted">Nobody has offered to help yet.</p>
          ) : (
            <ul className="grid divide-y divide-line">
              {q.data.helpers.map((h) => (
                <li key={h.id} className="flex items-center justify-between gap-3 py-3 first:pt-0 last:pb-0">
                  <div className="grid min-w-0 gap-1">
                    <UserLink user={h.helper} />
                    <span className="text-sm text-muted">Offered {formatRelativeTime(h.created_at)}</span>
                  </div>
                  <div className="flex items-center gap-2">
                    <HelpStatusBadge status={h.status} />
                    <Button size="sm" variant="secondary" onClick={() => { onClose(); submission.open(h.id) }}>Open</Button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>
      </DialogContent>
    </Dialog>
  )
}
