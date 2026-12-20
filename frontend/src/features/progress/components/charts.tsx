import { cn } from '@/lib/cn'

/** A single horizontal bar. Pure decoration: the number beside it carries the meaning. */
export function Bar({ value, max, tone = 'primary', className }: { value: number; max: number; tone?: 'primary' | 'secondary' | 'success'; className?: string }) {
  const pct = max > 0 ? Math.min(100, Math.round((value / max) * 100)) : 0
  const fill = tone === 'secondary' ? 'bg-secondary' : tone === 'success' ? 'bg-success' : 'bg-primary'
  return (
    <div className={cn('h-2.5 w-full overflow-hidden rounded-sm bg-sunken', className)} aria-hidden="true">
      <div className={cn('h-full', fill)} style={{ width: `${pct}%` }} />
    </div>
  )
}

/** A progress bar with a proper accessible name and value. */
export function Meter({ value, label, className }: { value: number; label: string; className?: string }) {
  const pct = Math.max(0, Math.min(100, Math.round(value)))
  return (
    <div role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct} className={cn('h-2.5 w-full overflow-hidden rounded-sm bg-sunken', className)}>
      <div className="h-full bg-primary" style={{ width: `${pct}%` }} />
    </div>
  )
}

interface LinePoint { label: string; value: number }

/**
 * A small line chart drawn in SVG from design tokens. `invert` puts the smallest value at the top, which is how
 * a rank reads (1 is best). A text list of the same points is provided for screen readers.
 */
export function LineChart({ points, invert, title }: { points: LinePoint[]; invert?: boolean; title: string }) {
  if (points.length === 0) return null
  const W = 320
  const H = 120
  const pad = 12
  const values = points.map((p) => p.value)
  const lo = Math.min(...values)
  const hi = Math.max(...values)
  const span = hi - lo || 1
  const x = (i: number) => (points.length === 1 ? W / 2 : pad + (i * (W - pad * 2)) / (points.length - 1))
  const y = (v: number) => {
    const t = (v - lo) / span
    return pad + (invert ? t : 1 - t) * (H - pad * 2)
  }
  const d = points.map((p, i) => `${i === 0 ? 'M' : 'L'}${x(i).toFixed(1)} ${y(p.value).toFixed(1)}`).join(' ')
  return (
    <figure>
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={title} className="h-32 w-full">
        <line x1={pad} x2={W - pad} y1={H - pad} y2={H - pad} className="stroke-line" strokeWidth="1" />
        <path d={d} fill="none" className="stroke-primary" strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" />
        {points.map((p, i) => <circle key={p.label} cx={x(i)} cy={y(p.value)} r="3" className="fill-primary" />)}
      </svg>
      <figcaption className="sr-only">{title}: {points.map((p) => `${p.label} ${p.value}`).join(', ')}</figcaption>
    </figure>
  )
}
