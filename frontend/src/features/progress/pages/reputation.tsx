import { Link } from 'react-router'
import { Card, CardBody, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { ErrorState } from '@/components/ui/error-state'
import { PageHeader } from '@/components/ui/page-header'
import { Skeleton } from '@/components/ui/skeleton'
import { paths } from '@/app/paths'
import { cn } from '@/lib/cn'
import { formatDateTime, formatNumber } from '@/lib/format'
import { Meter } from '../components/charts'
import { humanize } from '../components/badge-parts'
import { useLevels, useMyReputation, useReputationHistory } from '../hooks/use-progress'

const Loading = () => <Skeleton className="h-32" />

/** `/reputation` */
export function ReputationPage() {
  return (
    <>
      <PageHeader title="Reputation" description="Points for being helpful. They unlock levels and move you up the leaderboard." actions={<Button asChild variant="secondary"><Link to={paths.leaderboard}>Leaderboard</Link></Button>} />
      <div className="grid grid-cols-1 gap-6">
        <Hero />
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
          <Ladder />
          <History />
        </div>
      </div>
    </>
  )
}

function Hero() {
  const q = useMyReputation()
  if (q.isPending) return <Loading />
  if (q.isError) return <ErrorState error={q.error} onRetry={() => void q.refetch()} />
  const { reputation: r } = q.data
  return (
    <Card>
      <CardBody className="grid grid-cols-1 gap-4 md:grid-cols-[auto_1fr] md:items-center">
        <div className="flex items-center gap-4">
          <span aria-hidden="true" className="text-5xl leading-none">{r.level.icon}</span>
          <div>
            {/* Marigold is for reputation, so the points use the accent colour. */}
            <p className="text-3xl font-bold text-accent">{formatNumber(r.points)} <span className="text-base font-semibold text-muted">points</span></p>
            <p className="font-semibold">{r.level.name}</p>
          </div>
        </div>
        <div className="grid grid-cols-1 gap-2">
          {r.next_level ? (
            <>
              <p className="flex flex-wrap justify-between gap-2 text-sm">
                <span>Next: {r.next_level.icon} {r.next_level.name}</span>
                <span className="text-muted">{formatNumber(r.next_level.points_needed)} more points</span>
              </p>
              <Meter value={r.next_level.progress_percentage} label={`Progress to ${r.next_level.name}`} />
            </>
          ) : (
            <p className="text-sm text-muted">You’ve reached the highest level.</p>
          )}
          <p className="text-sm text-muted">Rank #{r.rank.global} of {formatNumber(r.rank.total_users)}</p>
        </div>
      </CardBody>
    </Card>
  )
}

function Ladder() {
  const levels = useLevels()
  const me = useMyReputation()
  const current = me.data?.reputation.level.name
  return (
    <Card>
      <CardHeader><CardTitle>Levels and how to earn points</CardTitle></CardHeader>
      <CardBody className="grid grid-cols-1 gap-5">
        {levels.isPending ? <Loading /> : levels.isError ? <ErrorState compact error={levels.error} onRetry={() => void levels.refetch()} /> : (
          <>
            <ol className="grid grid-cols-1 gap-2">
              {levels.data.levels.map((l) => (
                <li key={l.name} aria-current={l.name === current ? 'step' : undefined} className={cn('flex items-center justify-between gap-3 rounded-md border px-3 py-2', l.name === current ? 'border-accent bg-accent-soft' : 'border-line')}>
                  <span className="flex items-center gap-2 font-semibold"><span aria-hidden="true">{l.icon}</span>{l.name}{l.name === current ? <span className="text-sm font-medium text-muted">you are here</span> : null}</span>
                  <span className="text-sm tabular-nums text-muted">{formatNumber(l.min)}+ points</span>
                </li>
              ))}
            </ol>
            <div>
              <h3 className="mb-2 text-sm font-semibold">Ways to earn</h3>
              <ul className="grid divide-y divide-line text-sm">
                {levels.data.actions.map((a) => (
                  <li key={a.key} className="flex items-start justify-between gap-3 py-2">
                    <span>{a.description}</span>
                    <span className={cn('shrink-0 font-semibold tabular-nums', a.points >= 0 ? 'text-success' : 'text-danger')}>{a.points > 0 ? '+' : ''}{a.points}</span>
                  </li>
                ))}
              </ul>
            </div>
          </>
        )}
      </CardBody>
    </Card>
  )
}

function History() {
  const q = useReputationHistory()
  return (
    <Card>
      <CardHeader><CardTitle>History</CardTitle></CardHeader>
      <CardBody className="grid grid-cols-1 gap-4">
        {q.isPending ? <Loading /> : q.isError ? <ErrorState compact error={q.error} onRetry={() => void q.refetch()} /> : q.rows.length === 0 ? (
          <p className="text-sm text-muted">No reputation changes yet. Help someone or share a good post to get started.</p>
        ) : (
          <>
            {q.summary ? (
              <dl className="grid grid-cols-3 gap-3 text-sm">
                <div><dt className="text-muted">Gained</dt><dd className="text-lg font-bold text-success">+{formatNumber(q.summary.total_gained)}</dd></div>
                <div><dt className="text-muted">Lost</dt><dd className="text-lg font-bold text-danger">{formatNumber(q.summary.total_lost)}</dd></div>
                <div><dt className="text-muted">Net</dt><dd className="text-lg font-bold">{q.summary.net_change > 0 ? '+' : ''}{formatNumber(q.summary.net_change)}</dd></div>
              </dl>
            ) : null}
            <ul className="grid divide-y divide-line text-sm">
              {q.rows.map((h) => (
                <li key={h.id} className="flex items-center justify-between gap-3 py-2">
                  <span className="grid"><span>{humanize(h.action)}</span><span className="text-xs text-muted">{formatDateTime(h.created_at)}</span></span>
                  <span className="text-right"><span className={cn('block font-semibold tabular-nums', h.points_change >= 0 ? 'text-success' : 'text-danger')}>{h.points_change > 0 ? '+' : ''}{h.points_change}</span><span className="text-xs text-muted tabular-nums">{formatNumber(h.reputation_after)}</span></span>
                </li>
              ))}
            </ul>
            {q.hasNextPage ? <div className="flex justify-center"><Button variant="secondary" loading={q.isFetchingNextPage} onClick={() => void q.fetchNextPage()}>Load more</Button></div> : null}
          </>
        )}
      </CardBody>
    </Card>
  )
}
