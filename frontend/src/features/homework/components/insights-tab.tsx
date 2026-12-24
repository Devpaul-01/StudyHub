import { Flame } from 'lucide-react'
import { UserLink } from '@/features/profile/public'
import { Badge } from '@/components/ui/badge'
import { Card, CardBody, CardHeader, CardTitle } from '@/components/ui/card'
import { ErrorState } from '@/components/ui/error-state'
import { Skeleton } from '@/components/ui/skeleton'
import { formatDate, formatNumber } from '@/lib/format'
import { useCharts, useChampions, useStats, useStreak } from '../hooks/use-homework'
import type { Champion, HomeworkCharts } from '../types'

function Panel({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <Card>
      <CardHeader><CardTitle>{title}</CardTitle></CardHeader>
      <CardBody>{children}</CardBody>
    </Card>
  )
}

function Loading() { return <Skeleton className="h-24" /> }

export function InsightsTab() {
  return (
    <div className="grid grid-cols-1 gap-4">
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <StreakPanel />
        <StatsPanel />
      </div>
      <ChartsPanels />
      <ChampionsPanel />
    </div>
  )
}

function StreakPanel() {
  const q = useStreak()
  return (
    <Panel title="Help streak">
      {q.isPending ? <Loading /> : q.isError ? <ErrorState compact error={q.error} onRetry={() => void q.refetch()} /> : (
        <div className="grid grid-cols-1 gap-2">
          <p className="flex items-center gap-2 text-3xl font-bold">
            <Flame className="size-7 text-accent" aria-hidden="true" /> {q.data.current_streak} {q.data.current_streak === 1 ? 'day' : 'days'}
          </p>
          <p className="text-sm text-muted">Longest: {q.data.longest_streak} {q.data.longest_streak === 1 ? 'day' : 'days'}</p>
          {q.data.streak_at_risk ? <Badge tone="accent">Help someone today to keep it going</Badge> : q.data.helped_today ? <Badge tone="success">You’ve helped today</Badge> : null}
        </div>
      )}
    </Panel>
  )
}

function StatsPanel() {
  const q = useStats()
  return (
    <Panel title="Your numbers">
      {q.isPending ? <Loading /> : q.isError ? <ErrorState compact error={q.error} onRetry={() => void q.refetch()} /> : (
        <dl className="grid grid-cols-2 gap-3 sm:grid-cols-3">
          {([
            ['Assignments', q.data.my_assignments.total],
            ['Completed', q.data.my_assignments.completed],
            ['Overdue', q.data.my_assignments.overdue],
            ['Help received', q.data.help_received.total],
            ['Help given', q.data.help_given.total],
            ['Shared', q.data.my_assignments.shared_for_help],
          ] as const).map(([label, value]) => (
            <div key={label}>
              <dt className="text-sm text-muted">{label}</dt>
              <dd className="text-xl font-bold">{formatNumber(value)}</dd>
            </div>
          ))}
        </dl>
      )}
    </Panel>
  )
}

function Bar({ value, max, tone }: { value: number; max: number; tone: 'primary' | 'secondary' }) {
  const pct = max > 0 ? Math.round((value / max) * 100) : 0
  return (
    <div className="h-2.5 w-full overflow-hidden rounded-sm bg-sunken" aria-hidden="true">
      <div className={tone === 'primary' ? 'h-full bg-primary' : 'h-full bg-secondary'} style={{ width: `${pct}%` }} />
    </div>
  )
}

function ChartsPanels() {
  const q = useCharts()
  if (q.isPending) return <Loading />
  if (q.isError) return <ErrorState compact error={q.error} onRetry={() => void q.refetch()} />
  const c: HomeworkCharts = q.data
  const dayMax = Math.max(1, ...c.daily_activity.flatMap((d) => [d.helps_given, d.assignments_created]))
  const reactionMax = Math.max(1, ...c.reactions_received.map((r) => r.count))

  return (
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
      <Panel title="Last 7 days">
        <div className="mb-3 flex gap-4 text-sm text-muted">
          <span className="inline-flex items-center gap-1.5"><span className="size-2.5 rounded-sm bg-primary" aria-hidden="true" /> Helps given</span>
          <span className="inline-flex items-center gap-1.5"><span className="size-2.5 rounded-sm bg-secondary" aria-hidden="true" /> Assignments added</span>
        </div>
        <ul className="grid grid-cols-1 gap-2">
          {c.daily_activity.map((d) => (
            <li key={d.day} className="grid grid-cols-[2.5rem_1fr_auto] items-center gap-3 text-sm">
              <span className="text-muted">{d.day}</span>
              <div className="grid grid-cols-1 gap-1">
                <Bar value={d.helps_given} max={dayMax} tone="primary" />
                <Bar value={d.assignments_created} max={dayMax} tone="secondary" />
              </div>
              <span className="tabular-nums">{d.helps_given} · {d.assignments_created}</span>
            </li>
          ))}
        </ul>
      </Panel>

      <Panel title="Reactions you’ve received">
        <ul className="grid grid-cols-1 gap-2">
          {c.reactions_received.map((r) => (
            <li key={r.reaction} className="grid grid-cols-[8rem_1fr_auto] items-center gap-3 text-sm">
              <span>{r.reaction}</span>
              <Bar value={r.count} max={reactionMax} tone="primary" />
              <span className="tabular-nums">{r.count}</span>
            </li>
          ))}
        </ul>
        {c.response_time ? (
          <p className="mt-4 text-sm text-muted">Average response {c.response_time.average} · fastest {c.response_time.fastest} · {c.response_time.total_timed} timed</p>
        ) : null}
      </Panel>

      <Panel title="Where you help most">
        {c.subject_completion.length === 0 ? <p className="text-sm text-muted">Help someone to see your subjects here.</p> : (
          <ul className="grid grid-cols-1 gap-2">
            {c.subject_completion.map((s) => (
              <li key={s.subject} className="grid grid-cols-[8rem_1fr_auto] items-center gap-3 text-sm">
                <span className="truncate">{s.subject}</span>
                <Bar value={s.completed} max={s.total} tone="primary" />
                <span className="tabular-nums">{s.completed}/{s.total}</span>
              </li>
            ))}
          </ul>
        )}
      </Panel>
    </div>
  )
}

function ChampionRow({ label, c }: { label: string; c: Champion }) {
  return (
    <li className="flex flex-wrap items-center justify-between gap-2">
      <div className="grid grid-cols-1 gap-1">
        <span className="text-sm text-muted">{label}{c.subject ? ` · ${c.subject}` : ''}</span>
        <UserLink user={c.user} />
      </div>
      <span className="text-sm">{c.help_count} {c.help_count === 1 ? 'help' : 'helps'}{c.is_you ? ' · you' : ''}</span>
    </li>
  )
}

function ChampionsPanel() {
  const q = useChampions()
  return (
    <Panel title="This week’s champions">
      {q.isPending ? <Loading /> : q.isError ? <ErrorState compact error={q.error} onRetry={() => void q.refetch()} /> : (() => {
        const { champions, your_progress, week_start, week_end } = q.data
        const rows = [
          ...(champions.most_helpful ? [<ChampionRow key="mh" label="Most helpful" c={champions.most_helpful} />] : []),
          ...(champions.fastest_helper ? [<ChampionRow key="fh" label="Fastest helper" c={champions.fastest_helper} />] : []),
          ...champions.subject_champions.map((c) => <ChampionRow key={`${c.subject}-${c.user.id}`} label="Subject champion" c={c} />),
        ]
        return (
          <div className="grid grid-cols-1 gap-3">
            <p className="text-sm text-muted">{formatDate(week_start)} to {formatDate(week_end)} · you’ve helped {your_progress.total_helps} {your_progress.total_helps === 1 ? 'time' : 'times'} this week</p>
            {rows.length === 0 ? <p className="text-sm text-muted">No champions yet this week.</p> : <ul className="grid grid-cols-1 gap-3">{rows}</ul>}
          </div>
        )
      })()}
    </Panel>
  )
}
