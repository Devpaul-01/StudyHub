import { Download, Lightbulb } from 'lucide-react'
import { useState } from 'react'
import { Link } from 'react-router'
import { paths } from '@/app/paths'
import { Button } from '@/components/ui/button'
import { Card, CardBody, CardHeader, CardTitle } from '@/components/ui/card'
import { ErrorState } from '@/components/ui/error-state'
import { InfoBanner } from '@/components/ui/form-error'
import { Skeleton } from '@/components/ui/skeleton'
import { formatDate, formatNumber } from '@/lib/format'
import { downloadText, toCsv } from '../csv'
import { useComparison, useEngagement, useExport, useHeatmap, useImpact, useInsights, useOverview, usePostAnalytics, useWeeklySummary } from '../hooks/use-progress'
import type { ExportType } from '../types'
import { humanize } from './badge-parts'
import { Bar } from './charts'
import { Heatmap } from './heatmap'

function Panel({ title, children, className }: { title: string; children: React.ReactNode; className?: string }) {
  return (
    <Card className={className}>
      <CardHeader><CardTitle>{title}</CardTitle></CardHeader>
      <CardBody>{children}</CardBody>
    </Card>
  )
}
const Loading = () => <Skeleton className="h-24" />

function Stat({ label, value, hint }: { label: string; value: React.ReactNode; hint?: string }) {
  return (
    <div className="rounded-md border border-line bg-surface px-4 py-3">
      <dt className="text-sm text-muted">{label}</dt>
      <dd className="text-2xl font-bold">{value}</dd>
      {hint ? <dd className="text-xs text-muted">{hint}</dd> : null}
    </div>
  )
}

export function OverviewStats() {
  const q = useOverview()
  if (q.isPending) return <Loading />
  if (q.isError) return <ErrorState error={q.error} onRetry={() => void q.refetch()} />
  const { hero_stats: h, quick_facts: f, current_stats: c } = q.data
  return (
    <div className="grid grid-cols-1 gap-3">
      <dl className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label="Activity level" value={<span><span aria-hidden="true">{h.activity_level.emoji} </span>{humanize(h.activity_level.level)}</span>} />
        <Stat label="Reputation this week" value={`${h.reputation_change > 0 ? '+' : ''}${formatNumber(h.reputation_change)}`} hint={`${formatNumber(c.total_reputation)} in total`} />
        <Stat label="Views this week" value={formatNumber(h.weekly_views)} />
        <Stat label="Department rank" value={h.department_rank ? `#${h.department_rank}` : '–'} hint={f.department ?? undefined} />
      </dl>
      <p className="text-sm text-muted">{f.days_active} active days since you joined on {formatDate(f.joined_at)}.</p>
    </div>
  )
}

export function WeeklySummaryPanel() {
  const q = useWeeklySummary()
  return (
    <Panel title="This week">
      {q.isPending ? <Loading /> : q.isError ? <ErrorState compact error={q.error} onRetry={() => void q.refetch()} /> : (
        <div className="grid grid-cols-1 gap-3">
          <p className="text-sm">{q.data.message}</p>
          <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            {([['Posts', q.data.summary.posts_created], ['Connections', q.data.summary.new_connections], ['Badges', q.data.summary.badges_earned], ['Reputation', q.data.summary.reputation_earned]] as const).map(([k, v]) => (
              <div key={k}><dt className="text-sm text-muted">{k}</dt><dd className="text-xl font-bold">{formatNumber(v)}</dd></div>
            ))}
          </dl>
        </div>
      )}
    </Panel>
  )
}

export function HeatmapPanel() {
  const q = useHeatmap()
  return (
    <Panel title="Activity, last 90 days">
      {q.isPending ? <Loading /> : q.isError ? <ErrorState compact error={q.error} onRetry={() => void q.refetch()} /> : (
        <div className="grid grid-cols-1 gap-4">
          <Heatmap days={q.data.heatmap} />
          <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4 text-sm">
            <div><dt className="text-muted">Active days</dt><dd className="text-lg font-bold">{q.data.summary.active_days}/{q.data.summary.total_days}</dd></div>
            <div><dt className="text-muted">Current streak</dt><dd className="text-lg font-bold">{q.data.summary.current_streak} days</dd></div>
            <div><dt className="text-muted">Total score</dt><dd className="text-lg font-bold">{formatNumber(q.data.summary.total_score)}</dd></div>
            <div><dt className="text-muted">Best day</dt><dd className="text-lg font-bold">{q.data.summary.best_day ? formatDate(q.data.summary.best_day.date) : '–'}</dd></div>
          </dl>
        </div>
      )}
    </Panel>
  )
}

export function EngagementPanel() {
  const q = useEngagement()
  return (
    <Panel title="Engagement">
      {q.isPending ? <Loading /> : q.isError ? <ErrorState compact error={q.error} onRetry={() => void q.refetch()} /> : (() => {
        const { posts: p, comments: c, threads: t } = q.data
        return (
          <div className="grid grid-cols-1 gap-4">
            <dl className="grid grid-cols-2 gap-3 sm:grid-cols-3 text-sm">
              <div><dt className="text-muted">Posts</dt><dd className="text-lg font-bold">{p.total_created}</dd></div>
              <div><dt className="text-muted">Views</dt><dd className="text-lg font-bold">{formatNumber(p.total_views)}</dd></div>
              <div><dt className="text-muted">Likes received</dt><dd className="text-lg font-bold">{formatNumber(p.total_likes)}</dd></div>
              <div><dt className="text-muted">Avg views per post</dt><dd className="text-lg font-bold">{p.avg_views_per_post.toFixed(1)}</dd></div>
              <div><dt className="text-muted">Engagement rate</dt><dd className="text-lg font-bold">{p.engagement_rate.toFixed(1)}%</dd></div>
              <div><dt className="text-muted">Comments written</dt><dd className="text-lg font-bold">{c.total_created}</dd></div>
              <div><dt className="text-muted">Marked helpful</dt><dd className="text-lg font-bold">{c.marked_helpful}</dd></div>
              <div><dt className="text-muted">Marked as solution</dt><dd className="text-lg font-bold">{c.marked_solution}</dd></div>
              <div><dt className="text-muted">Threads</dt><dd className="text-lg font-bold">{t.created} started · {t.joined} joined</dd></div>
            </dl>
            {p.best_post ? (
              <div className="rounded-md border border-line p-3 text-sm">
                <p className="text-muted">Your best post</p>
                <p className="font-semibold">{p.best_post.title}</p>
                <p className="text-muted">{p.best_post.views} views · {p.best_post.likes} likes · {p.best_post.comments} comments</p>
                <Link to={`${paths.analytics}?post=${p.best_post.id}`} className="font-semibold hover:underline underline-offset-4">See how it did</Link>
              </div>
            ) : null}
          </div>
        )
      })()}
    </Panel>
  )
}

const num = (v: number | string): number => (typeof v === 'number' ? v : Number.parseFloat(v) || 0)

export function ComparisonPanel() {
  const q = useComparison()
  return (
    <Panel title="You and the average student">
      {q.isPending ? <Loading /> : q.isError ? <ErrorState compact error={q.error} onRetry={() => void q.refetch()} /> : (
        <ul className="grid grid-cols-1 gap-4">
          {(['posts', 'helpful', 'connections', 'reputation'] as const).map((k) => {
            const you = num(q.data.your_stats[k])
            const avg = num(q.data.average_stats[k])
            const max = Math.max(you, avg, 1)
            return (
              <li key={k} className="grid grid-cols-1 gap-1.5 text-sm">
                <p className="flex justify-between gap-2"><span className="font-semibold">{humanize(k)}</span><span className="text-muted">{humanize(q.data.comparison[k].status)}</span></p>
                <div className="grid grid-cols-[3.5rem_1fr_auto] items-center gap-2"><span className="text-muted">You</span><Bar value={you} max={max} /><span className="tabular-nums">{formatNumber(you)}</span></div>
                <div className="grid grid-cols-[3.5rem_1fr_auto] items-center gap-2"><span className="text-muted">Average</span><Bar value={avg} max={max} tone="secondary" /><span className="tabular-nums">{formatNumber(Math.round(avg * 10) / 10)}</span></div>
              </li>
            )
          })}
        </ul>
      )}
    </Panel>
  )
}

export function ImpactPanel() {
  const q = useImpact()
  return (
    <Panel title="Your impact">
      {q.isPending ? <Loading /> : q.isError ? <ErrorState compact error={q.error} onRetry={() => void q.refetch()} /> : (
        <div className="grid grid-cols-1 gap-3">
          <p className="text-sm text-muted">Impact score <strong className="text-lg text-fg">{formatNumber(q.data.impact_score)}</strong></p>
          <dl className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-3">
            {Object.entries(q.data.impact).map(([k, v]) => <div key={k}><dt className="text-muted">{humanize(k)}</dt><dd className="text-lg font-bold">{formatNumber(v)}</dd></div>)}
          </dl>
        </div>
      )}
    </Panel>
  )
}

export function InsightsPanel() {
  const q = useInsights()
  return (
    <Panel title="Insights">
      {q.isPending ? <Loading /> : q.isError ? <ErrorState compact error={q.error} onRetry={() => void q.refetch()} /> : q.data.insights.length === 0 ? (
        <p className="text-sm text-muted">Insights appear once you’ve posted, helped or logged in for a few days.</p>
      ) : (
        <ul className="grid grid-cols-1 gap-3">
          {q.data.insights.map((i) => (
            <li key={i.title} className="flex gap-3">
              <Lightbulb className="mt-0.5 size-5 shrink-0 text-muted" aria-hidden="true" />
              <div className="text-sm"><p className="font-semibold">{i.title}</p><p>{i.message}</p><p className="text-muted">{i.actionable}</p></div>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  )
}

const EXPORTS: { type: ExportType; label: string }[] = [
  { type: 'overview', label: 'Overview' },
  { type: 'activity', label: 'Activity' },
  { type: 'reputation', label: 'Reputation' },
  { type: 'posts', label: 'Posts' },
]

export function ExportPanel() {
  const exp = useExport()
  const [note, setNote] = useState<string>()
  const run = async (type: ExportType, label: string) => {
    setNote(undefined)
    try {
      const data = await exp.mutateAsync(type)
      if (data.records.length === 0) return setNote(`There is nothing in ${label.toLowerCase()} to export yet.`)
      downloadText(`studyhub-${type}-${new Date().toISOString().slice(0, 10)}.csv`, toCsv(data.records))
      setNote(`${label} exported (${data.records.length} rows).${data.truncated ? ' It was too long to include everything, so older rows were left out.' : ''}`)
    } catch {
      // The global mutation handler already shows the error.
    }
  }
  return (
    <Panel title="Export your data">
      <div className="grid grid-cols-1 gap-3">
        <p className="text-sm text-muted">Download a CSV you can open in a spreadsheet.</p>
        <div className="flex flex-wrap gap-2">
          {EXPORTS.map((e) => (
            <Button key={e.type} variant="secondary" loading={exp.isPending && exp.variables === e.type} onClick={() => void run(e.type, e.label)}>
              <Download aria-hidden="true" /> {e.label}
            </Button>
          ))}
        </div>
        {note ? <InfoBanner>{note}</InfoBanner> : null}
      </div>
    </Panel>
  )
}

export function PostAnalyticsPanel({ id, onClose }: { id: number; onClose: () => void }) {
  const q = usePostAnalytics(id)
  return (
    <Card>
      <CardHeader>
        <CardTitle>{q.data ? q.data.post.title : 'Post analytics'}</CardTitle>
        <Button variant="ghost" size="sm" onClick={onClose}>Back to overview</Button>
      </CardHeader>
      <CardBody>
        {q.isPending ? <Loading /> : q.isError ? <ErrorState error={q.error} onRetry={() => void q.refetch()} /> : (
          <div className="grid grid-cols-1 gap-4">
            <p className="text-sm text-muted">Posted {formatDate(q.data.post.posted_at)}</p>
            <dl className="grid grid-cols-2 gap-3 sm:grid-cols-5 text-sm">
              <div><dt className="text-muted">Views</dt><dd className="text-xl font-bold">{formatNumber(q.data.metrics.views)}</dd></div>
              <div><dt className="text-muted">Reactions</dt><dd className="text-xl font-bold">{formatNumber(q.data.metrics.reactions)}</dd></div>
              <div><dt className="text-muted">Comments</dt><dd className="text-xl font-bold">{formatNumber(q.data.metrics.comments)}</dd></div>
              <div><dt className="text-muted">Bookmarks</dt><dd className="text-xl font-bold">{formatNumber(q.data.metrics.bookmarks)}</dd></div>
              <div><dt className="text-muted">Engagement</dt><dd className="text-xl font-bold">{q.data.metrics.engagement_rate.toFixed(1)}%</dd></div>
            </dl>
            {Object.keys(q.data.reactions).length > 0 ? (
              <ul className="flex flex-wrap gap-2 text-sm">
                {Object.entries(q.data.reactions).map(([r, n]) => <li key={r} className="rounded-sm border border-line px-2 py-1">{humanize(r)} · {n}</li>)}
              </ul>
            ) : <p className="text-sm text-muted">No reactions yet.</p>}
            <Link to={paths.post(q.data.post.id)} className="text-sm font-semibold hover:underline underline-offset-4">Open the post</Link>
          </div>
        )}
      </CardBody>
    </Card>
  )
}
