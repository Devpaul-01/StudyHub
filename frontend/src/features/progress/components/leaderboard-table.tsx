import { ArrowDown, ArrowUp, Flame, Minus } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { cn } from '@/lib/cn'
import { formatNumber } from '@/lib/format'
import { ReputationBadge, UserLink } from '@/features/profile/public'
import type { LeaderboardEntry } from '../types'

/** Positive means the student moved up since the last snapshot. */
export function RankChange({ change }: { change: number | null | undefined }) {
  if (change === null || change === undefined) return null
  if (change === 0) return <span className="inline-flex items-center text-muted" aria-label="No change"><Minus className="size-3.5" aria-hidden="true" /></span>
  const up = change > 0
  return (
    <span className={cn('inline-flex items-center gap-0.5 text-xs font-semibold', up ? 'text-success' : 'text-danger')} aria-label={`${up ? 'Up' : 'Down'} ${Math.abs(change)}`}>
      {up ? <ArrowUp className="size-3.5" aria-hidden="true" /> : <ArrowDown className="size-3.5" aria-hidden="true" />}
      {Math.abs(change)}
    </span>
  )
}

export function StreakChip({ days }: { days: number }) {
  if (days <= 0) return null
  return (
    <Badge tone="accent"><Flame aria-hidden="true" /> {days}</Badge>
  )
}

interface Props {
  entries: LeaderboardEntry[]
  caption: string
  /** Hide the rank-change column on boards that do not report it. */
  showChange?: boolean
}

export function LeaderboardTable({ entries, caption, showChange }: Props) {
  return (
    <div className="relative overflow-x-auto rounded-md border border-line">
      <table className="w-full text-sm sm:min-w-[34rem]">
        <caption className="sr-only">{caption}</caption>
        <thead className="bg-sunken text-left text-muted">
          <tr>
            <th scope="col" className="w-12 px-2 py-2 font-semibold sm:w-16 sm:px-3">Rank</th>
            <th scope="col" className="px-2 py-2 font-semibold sm:px-3">Student</th>
            <th scope="col" className="hidden px-3 py-2 font-semibold sm:table-cell">Level</th>
            <th scope="col" className="px-2 py-2 text-right font-semibold sm:px-3">Score</th>
            <th scope="col" className="hidden px-3 py-2 font-semibold sm:table-cell"><span className="sr-only">Login streak</span></th>
          </tr>
        </thead>
        <tbody className="divide-y divide-line">
          {entries.map((e) => (
            <tr key={`${e.rank}-${e.user.id}`} className={cn(e.is_you && 'bg-primary-soft')} aria-current={e.is_you ? 'true' : undefined}>
              <td className="px-2 py-2 align-middle sm:px-3">
                <span className="flex items-center gap-1.5 font-bold tabular-nums">{e.rank}{showChange ? <RankChange change={e.rank_change} /> : null}</span>
              </td>
              {/* max-w-0 + w-full: this column takes the space that is left and its text can shrink. */}
              <td className="w-full max-w-0 px-2 py-2 sm:px-3">
                <div className="grid grid-cols-1 justify-items-start gap-0.5">
                  <UserLink user={e.user} />
                  <span className="break-words text-xs text-muted">{[e.user.department, e.user.class_level].filter(Boolean).join(' · ')}{e.is_you ? ' · you' : ''}</span>
                  <span className="sm:hidden"><ReputationBadge level={e.reputation.level.name} /></span>
                </div>
              </td>
              <td className="hidden px-3 py-2 sm:table-cell"><ReputationBadge level={e.reputation.level.name} /></td>
              <td className="px-2 py-2 text-right font-semibold tabular-nums sm:px-3">{formatNumber(e.score)}</td>
              <td className="hidden px-3 py-2 sm:table-cell"><StreakChip days={e.streaks.login_streak} /></td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}
