import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { errorMessage } from '@/core/api'
import { Button } from '@/components/ui/button'
import { Card, CardBody } from '@/components/ui/card'
import { ErrorState } from '@/components/ui/error-state'
import { Spinner } from '@/components/ui/spinner'
import { adminApi, type Report } from '../api'

const control = 'min-h-10 rounded-md border border-line bg-surface px-3 text-sm'

function ReportCard({ report }: { report: Report }) {
  const client = useQueryClient()
  const [action, setAction] = useState('content_removed')
  const [severity, setSeverity] = useState('low')
  const [notes, setNotes] = useState('')
  const resolve = useMutation({
    mutationFn: () =>
      adminApi.resolve(report, { action_taken: action, review_notes: notes.trim(), ...(action === 'warning_issued' && { severity }) }),
    // Also on failure: a 409 means someone else resolved it, so show their result.
    onSettled: () => client.invalidateQueries({ queryKey: ['admin', 'reports'] }),
  })
  const preview = report.content_preview
  const text = preview ? (report.type === 'post' ? `${preview.title || '(untitled)'}: ${preview.excerpt ?? ''}` : preview.body) : '(content not available)'

  return (
    <Card>
      <CardBody className="grid gap-2">
        <p className="text-sm font-bold">
          {report.type} · {report.reason}
          {preview?.removed ? ' · content removed' : ''}
        </p>
        <p className="break-words">{text}</p>
        <p className="text-sm text-muted">
          Reported by {report.reporter?.name ?? 'Unknown'}
          {report.description ? `: ${report.description}` : ''}
        </p>
        {report.status === 'pending' ? (
          <div className="flex flex-wrap gap-2">
            <select aria-label="Action" className={control} value={action} onChange={(e) => setAction(e.target.value)}>
              <option value="content_removed">Remove content</option>
              <option value="warning_issued">Issue warning</option>
              <option value="no_action">No action needed</option>
            </select>
            {action === 'warning_issued' ? (
              <select aria-label="Severity" className={control} value={severity} onChange={(e) => setSeverity(e.target.value)}>
                <option value="low">Low severity</option>
                <option value="medium">Medium severity</option>
                <option value="high">High severity</option>
              </select>
            ) : null}
            <input aria-label="Notes" placeholder="Notes (optional)" maxLength={2000} className={`${control} min-w-0 flex-1`} value={notes} onChange={(e) => setNotes(e.target.value)} />
            <Button disabled={resolve.isPending} onClick={() => resolve.mutate()}>Resolve</Button>
          </div>
        ) : (
          <p className="text-sm text-muted">
            Resolved by {report.reviewer?.name ?? 'unknown'} · {report.action_taken?.replaceAll('_', ' ')}
          </p>
        )}
        {resolve.error ? <p role="alert" className="text-sm text-danger">{errorMessage(resolve.error)}</p> : null}
      </CardBody>
    </Card>
  )
}

export function ModerationQueue() {
  const [status, setStatus] = useState('pending')
  const [type, setType] = useState('all')
  const [page, setPage] = useState(1)
  const query = useQuery({
    queryKey: ['admin', 'reports', status, type, page],
    queryFn: () => adminApi.reports(status, type, page),
    placeholderData: keepPreviousData,
  })
  const data = query.data
  // The last report on a later page was just resolved: step back.
  if (data && !query.isPlaceholderData && !data.reports.length && page > 1) setPage(page - 1)
  const pages = data?.pagination.pages || 1

  return (
    <section className="grid gap-3">
      <h2 className="font-title text-2xl">Moderation queue</h2>
      <div className="flex flex-wrap gap-2">
        <select aria-label="Status" className={control} value={status} onChange={(e) => { setStatus(e.target.value); setPage(1) }}>
          <option value="pending">Pending</option>
          <option value="resolved">Resolved</option>
        </select>
        <select aria-label="Content type" className={control} value={type} onChange={(e) => { setType(e.target.value); setPage(1) }}>
          <option value="all">All content</option>
          <option value="post">Posts</option>
          <option value="message">Messages</option>
        </select>
      </div>
      {query.isPending ? <Spinner label="Loading reports" /> : null}
      {query.error ? <ErrorState compact error={query.error} onRetry={() => void query.refetch()} /> : null}
      {data && !data.reports.length ? <p className="text-muted">No reports match this filter.</p> : null}
      {data?.reports.map((r) => <ReportCard key={`${r.type}-${r.id}`} report={r} />)}
      {pages > 1 ? (
        <div className="flex items-center gap-3">
          <Button variant="secondary" disabled={page <= 1} onClick={() => setPage(page - 1)}>Previous</Button>
          <span className="text-sm text-muted">Page {page} of {pages}</span>
          <Button variant="secondary" disabled={page >= pages} onClick={() => setPage(page + 1)}>Next</Button>
        </div>
      ) : null}
    </section>
  )
}
