import { Link } from 'react-router'
import { paths } from '@/app/paths'
import { Card, CardBody, CardHeader, CardTitle } from '@/components/ui/card'
import { ErrorState } from '@/components/ui/error-state'
import { Skeleton } from '@/components/ui/skeleton'
import { formatDate, formatNumber } from '@/lib/format'
import { UserLink } from '@/features/profile/public'
import { useBoardStats, useBreakdown, useMyRank, useNearby, useRankHistory, useRising } from '../hooks/use-progress'
import type { Period } from '../types'
import { Bar, LineChart, Meter } from './charts'
import { LeaderboardTable } from './leaderboard-table'

function Panel({ title, children, action }: { title: string; children: React.ReactNode; action?: React.ReactNode }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>{title}</CardTitle>
        {action}
      </CardHeader>
      <CardBody>{children}</CardBody>
    </Card>
  )
}
const Loading = () => <Skeleton className="h-24" />
const humanize = (s: string) => s.replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase())

export function StatsStrip() {
  const q = useBoardStats()
  if (q.isPending) return <Loading />
  if (q.isError) return null // a failed summary strip should not block the board below it
  const s = q.data
  const items = [
    ['Students', formatNumber(s.total_students)],
    ['Active this week', formatNumber(s.active_this_week)],
    ['Average reputation', formatNumber(Math.round(s.avg_reputation))],
    ['Earned this week', formatNumber(s.week_rep_earned)],
  ] as const
  return (
    <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
      {items.map(([k, v]) => (
        <div key={k} className="rounded-md border border-line bg-surface px-4 py-3">
          <dt className="text-sm text-muted">{k}</dt>
          <dd className="text-xl font-bold">{v}</dd>
        </div>
      ))}
    </dl>
  )
}

export function PositionCard({ period }: { period: Period }) {
  const rank = useMyRank(period)
  const history = useRankHistory()
  return (
    <Panel title="Your position" action={<Link to={paths.reputation} className="text-sm font-semibold hover:underline underline-offset-4">Reputation</Link>}>
      {rank.isPending ? <Loading /> : rank.isError ? <ErrorState compact error={rank.error} onRetry={() => void rank.refetch()} /> : (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          <div className="grid grid-cols-1 gap-3">
            <p className="text-3xl font-bold">#{rank.data.rank.global} <span className="text-base font-normal text-muted">of {formatNumber(rank.data.rank.total_users)}</span></p>
            <p className="text-sm text-muted">
              Top {Math.max(1, Math.round(100 - rank.data.rank.percentile + 1))}% of students
              {rank.data.rank.department ? ` · #${rank.data.rank.department} in ${rank.data.rank.department_name}` : ''}
            </p>
            <div className="grid grid-cols-1 gap-1">
              <p className="flex items-center justify-between text-sm"><span>{rank.data.level.current.icon} {rank.data.level.current.name}</span><span className="text-muted">{rank.data.level.points_to_next ? `${rank.data.level.points_to_next} points to the next level` : 'Top level'}</span></p>
              <Meter value={rank.data.level.progress_pct} label="Progress to the next level" />
            </div>
          </div>
          <div>
            <p className="mb-1 text-sm font-semibold">Global rank, last {history.data?.weeks_back ?? 8} weeks</p>
            {history.isPending ? <Loading /> : history.isError || history.data.history.length === 0 ? (
              <p className="text-sm text-muted">Your rank history appears here after the first weekly snapshot.</p>
            ) : (
              <LineChart invert title="Global rank by week" points={history.data.history.filter((h) => h.global_rank !== null).map((h) => ({ label: formatDate(h.date), value: h.global_rank as number }))} />
            )}
          </div>
        </div>
      )}
    </Panel>
  )
}

export function RisingPanel() {
  const q = useRising()
  return (
    <Panel title="Rising this week">
      {q.isPending ? <Loading /> : q.isError ? <ErrorState compact error={q.error} onRetry={() => void q.refetch()} /> : q.data.rising_stars.length === 0 ? (
        <p className="text-sm text-muted">No one has earned reputation yet this week.</p>
      ) : (
        <ol className="grid grid-cols-1 gap-3">
          {q.data.rising_stars.map((s) => (
            <li key={s.user.id} className="flex items-center justify-between gap-3">
              <div className="flex min-w-0 items-center gap-2"><span className="w-5 text-sm font-bold tabular-nums">{s.rank}</span><UserLink user={s.user} /></div>
              <span className="text-sm font-semibold text-success">+{s.weekly_gain}</span>
            </li>
          ))}
        </ol>
      )}
    </Panel>
  )
}

export function NearbyPanel({ period }: { period: Period }) {
  const q = useNearby(period)
  return (
    <Panel title="Around you">
      {q.isPending ? <Loading /> : q.isError ? <ErrorState compact error={q.error} onRetry={() => void q.refetch()} /> : q.data.nearby.length === 0 ? (
        <p className="text-sm text-muted">Nobody to compare with yet.</p>
      ) : (
        <LeaderboardTable entries={q.data.nearby} caption="Students ranked near you" />
      )}
    </Panel>
  )
}

export function BreakdownPanel({ period }: { period: Period }) {
  const q = useBreakdown(period)
  return (
    <Panel title="How your score is made">
      {q.isPending ? <Loading /> : q.isError ? <ErrorState compact error={q.error} onRetry={() => void q.refetch()} /> : (() => {
        const b = q.data
        const actions = Object.entries(b.by_action).sort((x, y) => Math.abs(y[1].total_points) - Math.abs(x[1].total_points))
        const max = Math.max(1, ...actions.map(([, v]) => Math.abs(v.total_points)))
        return (
          <div className="grid grid-cols-1 gap-5">
            <dl className="grid grid-cols-3 gap-3 text-sm">
              <div><dt className="text-muted">This period</dt><dd className="text-xl font-bold">{formatNumber(b.total_period_score)}</dd></div>
              <div><dt className="text-muted">Earned</dt><dd className="text-xl font-bold text-success">+{formatNumber(b.total_positive)}</dd></div>
              <div><dt className="text-muted">Lost</dt><dd className="text-xl font-bold text-danger">{formatNumber(b.total_negative)}</dd></div>
            </dl>
            {actions.length === 0 ? <p className="text-sm text-muted">No points in this period yet.</p> : (
              <ul className="grid grid-cols-1 gap-2">
                {actions.map(([action, v]) => (
                  <li key={action} className="grid grid-cols-[9rem_1fr_auto] items-center gap-3 text-sm">
                    <span className="truncate">{humanize(action)}</span>
                    <Bar value={Math.abs(v.total_points)} max={max} />
                    <span className="tabular-nums">{v.total_points > 0 ? '+' : ''}{v.total_points} <span className="text-muted">({v.count}×)</span></span>
                  </li>
                ))}
              </ul>
            )}
            <div>
              <h3 className="mb-1 text-sm font-semibold">Ways to earn more</h3>
              <ul className="grid list-disc gap-1 pl-5 text-sm">{b.scoring_tips.map((t) => <li key={t}>{t}</li>)}</ul>
              {b.consistency_note ? <p className="mt-2 text-sm text-muted">{b.consistency_note}</p> : null}
            </div>
            {b.recent_events.length > 0 ? (
              <div>
                <h3 className="mb-1 text-sm font-semibold">Recent events</h3>
                <ul className="grid divide-y divide-line text-sm">
                  {b.recent_events.map((e, i) => (
                    <li key={`${e.created_at}-${i}`} className="flex justify-between gap-3 py-1.5">
                      <span>{humanize(e.action)}</span>
                      <span className={e.points_change >= 0 ? 'font-semibold text-success' : 'font-semibold text-danger'}>{e.points_change > 0 ? '+' : ''}{e.points_change}</span>
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
          </div>
        )
      })()}
    </Panel>
  )
}

