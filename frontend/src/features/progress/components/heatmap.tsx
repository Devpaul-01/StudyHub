import { cn } from '@/lib/cn'
import { formatDate } from '@/lib/format'
import type { HeatmapDay } from '../types'

const LEVEL = ['bg-sunken', 'bg-primary/25', 'bg-primary/50', 'bg-primary/75', 'bg-primary']
const level = (n: number) => LEVEL[Math.max(0, Math.min(4, Math.round(n)))]!

/** A contribution-style grid: one column per week, Monday at the top. Colour steps come from the primary token. */
export function Heatmap({ days }: { days: HeatmapDay[] }) {
  if (days.length === 0) return null
  const sorted = [...days].sort((a, b) => a.date.localeCompare(b.date))
  // Pad the first week so the first day lands on its weekday row (Monday = 0).
  const lead = (new Date(`${sorted[0]!.date}T00:00:00`).getDay() + 6) % 7
  const active = sorted.filter((d) => d.score > 0)
  const label = (d: HeatmapDay) => `${formatDate(d.date)}: ${d.score} points, ${d.posts} posts, ${d.comments} comments, ${d.messages} messages, ${d.helpful} helpful`

  return (
    <div className="grid grid-cols-1 gap-3">
      <div className="overflow-x-auto pb-1">
        <div role="img" aria-label={`Activity over the last ${sorted.length} days. ${active.length} active days.`} className="grid w-max grid-flow-col grid-rows-7 gap-1">
          {Array.from({ length: lead }, (_, i) => <span key={`pad-${i}`} className="size-3.5" aria-hidden="true" />)}
          {sorted.map((d) => <span key={d.date} title={label(d)} className={cn('size-3.5 rounded-sm', level(d.level))} />)}
        </div>
      </div>
      <div className="flex items-center gap-2 text-xs text-muted" aria-hidden="true">
        Less {LEVEL.map((c) => <span key={c} className={cn('size-3.5 rounded-sm', c)} />)} More
      </div>
      <details className="text-sm">
        <summary className="cursor-pointer font-semibold">Day by day</summary>
        {active.length === 0 ? <p className="mt-2 text-muted">No activity in this period.</p> : (
          <ul className="mt-2 grid max-h-64 gap-1 overflow-y-auto">
            {[...active].reverse().map((d) => <li key={d.date}>{label(d)}</li>)}
          </ul>
        )}
      </details>
    </div>
  )
}
