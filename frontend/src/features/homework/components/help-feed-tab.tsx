import { HandHelping } from 'lucide-react'
import { useState } from 'react'
import { UserLink } from '@/features/profile/public'
import { Button } from '@/components/ui/button'
import { Card, CardBody } from '@/components/ui/card'
import { EmptyState } from '@/components/ui/empty-state'
import { ErrorState } from '@/components/ui/error-state'
import { Select } from '@/components/ui/select'
import { Skeleton } from '@/components/ui/skeleton'
import { formatDateTime } from '@/lib/format'
import { paths } from '@/app/paths'
import { Link } from 'react-router'
import type { FeedFilters } from '../api'
import { useHelpFeed, useOfferHelp } from '../hooks/use-homework'
import { useSubmissionParam } from '../hooks/use-submission-param'
import { DIFFICULTIES, type FeedItem } from '../types'
import { DifficultyBadge, HelpStatusBadge, UrgencyBadge } from './badges'

const ANY = 'any'
const SORTS = [
  { value: 'urgency', label: 'Most urgent' },
  { value: 'recent', label: 'Newest' },
  { value: 'difficulty', label: 'Easiest first' },
]

export function HelpFeedTab() {
  const [filters, setFilters] = useState<FeedFilters>({ sort: 'urgency' })
  const q = useHelpFeed(filters)
  const offer = useOfferHelp()
  const submission = useSubmissionParam()

  const onOffer = async (item: FeedItem) => {
    const res = await offer.mutateAsync(item.id).catch(() => undefined)
    if (res) submission.open(res.submission_id)
  }

  return (
    <div className="grid grid-cols-1 gap-4">
      <div className="flex flex-wrap gap-3">
        <Select aria-label="Subject" value={filters.subject ?? ANY} onValueChange={(v) => setFilters((f) => ({ ...f, subject: v === ANY ? undefined : v }))} options={[{ value: ANY, label: 'All subjects' }, ...q.subjects.map((s) => ({ value: s, label: s }))]} />
        <Select aria-label="Difficulty" value={filters.difficulty ?? ANY} onValueChange={(v) => setFilters((f) => ({ ...f, difficulty: v === ANY ? undefined : v }))} options={[{ value: ANY, label: 'Any difficulty' }, ...DIFFICULTIES.map((d) => ({ value: d, label: d.charAt(0).toUpperCase() + d.slice(1) }))]} />
        <Select aria-label="Sort by" value={filters.sort} onValueChange={(v) => setFilters((f) => ({ ...f, sort: v as FeedFilters['sort'] }))} options={SORTS} />
      </div>

      {q.isPending ? (
        <div className="grid grid-cols-1 gap-3" aria-busy="true" aria-label="Loading help requests">{[0, 1, 2].map((i) => <Skeleton key={i} className="h-28" />)}</div>
      ) : q.isError ? (
        <ErrorState error={q.error} onRetry={() => void q.refetch()} />
      ) : q.items.length === 0 ? (
        <EmptyState
          icon={HandHelping}
          title="No one needs help right now"
          description={q.message ?? 'When a connection shares an assignment, it shows up here.'}
          action={<Button asChild variant="secondary"><Link to={paths.connections}>Find connections</Link></Button>}
        />
      ) : (
        <>
          <ul className="grid grid-cols-1 gap-3">
            {q.items.map((item) => (
              <li key={item.id}>
                <Card>
                  <CardBody className="grid grid-cols-1 gap-3">
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <h3 className="truncate text-base font-bold">{item.title}</h3>
                        <p className="text-sm text-muted">{item.subject ? `${item.subject} · ` : ''}Due {formatDateTime(item.due_date)}</p>
                      </div>
                      <UrgencyBadge level={item.urgency_level} />
                    </div>
                    {item.description ? <p className="line-clamp-2 break-words text-sm">{item.description}</p> : null}
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div className="flex flex-wrap items-center gap-2">
                        <UserLink user={item.student} size="xs" />
                        <DifficultyBadge difficulty={item.difficulty} />
                        {item.help_count > 0 ? <span className="text-sm text-muted">{item.help_count} helping</span> : null}
                      </div>
                      {item.already_helping && item.my_submission_id ? (
                        <div className="flex items-center gap-2">
                          {item.my_help_status ? <HelpStatusBadge status={item.my_help_status} /> : null}
                          <Button size="sm" variant="secondary" onClick={() => submission.open(item.my_submission_id as number)}>Open</Button>
                        </div>
                      ) : (
                        <Button size="sm" loading={offer.isPending && offer.variables === item.id} onClick={() => void onOffer(item)}>Offer to help</Button>
                      )}
                    </div>
                  </CardBody>
                </Card>
              </li>
            ))}
          </ul>
          {q.hasNextPage ? (
            <div className="flex justify-center"><Button variant="secondary" loading={q.isFetchingNextPage} onClick={() => void q.fetchNextPage()}>Load more</Button></div>
          ) : null}
        </>
      )}
    </div>
  )
}
