import { Award, Star } from 'lucide-react'
import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent } from '@/components/ui/dialog'
import { EmptyState } from '@/components/ui/empty-state'
import { ErrorState } from '@/components/ui/error-state'
import { InfoBanner } from '@/components/ui/form-error'
import { Skeleton } from '@/components/ui/skeleton'
import { UserAvatar } from '@/components/ui/avatar'
import { formatDate, formatNumber } from '@/lib/format'
import { ReputationBadge, UserLink } from '@/features/profile/public'
import { useBadgeCatalog, useBadgeDetails, useBadgeProgress, useCheckBadges, useFeatureBadge, useMyBadges, useTopEarners } from '../hooks/use-progress'
import type { EarnedBadge } from '../types'
import { BadgeTile, RarityTag, humanize } from './badge-parts'
import { Meter } from './charts'

const MAX_FEATURED = 3
const Loading = () => <div className="grid grid-cols-1 gap-3 sm:grid-cols-2" aria-busy="true" aria-label="Loading badges"><Skeleton className="h-24" /><Skeleton className="h-24" /></div>

export function MyBadgesTab({ onOpen }: { onOpen: (id: number) => void }) {
  const q = useMyBadges()
  const feature = useFeatureBadge()
  const check = useCheckBadges()
  const [checked, setChecked] = useState<{ names: string[] } | null>(null)

  const runCheck = async () => {
    setChecked(null)
    try {
      // The server answers 201 with the new badges, or 200 with no data when nothing was earned.
      const res = await check.mutateAsync()
      setChecked({ names: (res?.badges ?? []).map((b) => b.name) })
    } catch {
      // The global mutation handler already shows the error.
    }
  }

  if (q.isPending) return <Loading />
  if (q.isError) return <ErrorState error={q.error} onRetry={() => void q.refetch()} />
  const featuredCount = q.data.featured.length
  const toggle = (b: EarnedBadge) => feature.mutate({ id: b.id, featured: !b.is_featured })

  return (
    <div className="grid grid-cols-1 gap-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-muted">{q.data.total_earned} earned · {featuredCount}/{MAX_FEATURED} featured on your profile</p>
        <Button variant="secondary" loading={check.isPending} onClick={() => void runCheck()}>Check for new badges</Button>
      </div>
      {checked ? (
        <InfoBanner>{checked.names.length > 0 ? `You earned: ${checked.names.join(', ')}.` : 'No new badges yet. Keep going.'}</InfoBanner>
      ) : null}
      {q.data.badges.length === 0 ? (
        <EmptyState icon={Award} title="No badges yet" description="Post, help others and stay active to earn your first one. See the All badges tab for what’s available." />
      ) : (
        <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          {q.data.badges.map((b) => (
            <li key={b.id}>
              <BadgeTile
                badge={b}
                earned
                onOpen={() => onOpen(b.id)}
                footer={
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs text-muted">Earned {formatDate(b.earned_at)}</span>
                    <Button
                      size="sm"
                      variant={b.is_featured ? 'secondary' : 'ghost'}
                      disabled={!b.is_featured && featuredCount >= MAX_FEATURED}
                      loading={feature.isPending && feature.variables?.id === b.id}
                      aria-pressed={b.is_featured}
                      aria-label={`${b.is_featured ? 'Unfeature' : 'Feature'} ${b.name}`}
                      onClick={() => toggle(b)}
                    >
                      <Star aria-hidden="true" /> {b.is_featured ? 'Featured' : 'Feature'}
                    </Button>
                  </div>
                }
              />
            </li>
          ))}
        </ul>
      )}
      {featuredCount >= MAX_FEATURED ? <p className="text-sm text-muted">You can feature up to {MAX_FEATURED} badges. Unfeature one to pick another.</p> : null}
    </div>
  )
}

export function AllBadgesTab({ onOpen }: { onOpen: (id: number) => void }) {
  const q = useBadgeCatalog()
  if (q.isPending) return <Loading />
  if (q.isError) return <ErrorState error={q.error} onRetry={() => void q.refetch()} />
  return (
    <div className="grid grid-cols-1 gap-6">
      <p className="text-sm text-muted">{q.data.earned} of {q.data.total} earned</p>
      {Object.entries(q.data.by_category).map(([category, badges]) => (
        <section key={category} aria-labelledby={`cat-${category}`} className="grid grid-cols-1 gap-3">
          <h2 id={`cat-${category}`} className="text-base font-bold">{humanize(category)}</h2>
          <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            {badges.map((b) => (
              <li key={b.id}>
                <BadgeTile badge={b} earned={b.has_earned} dim={!b.has_earned} onOpen={() => onOpen(b.id)} footer={<span className="text-xs text-muted">{formatNumber(b.awarded_count)} {b.awarded_count === 1 ? 'student has' : 'students have'} this</span>} />
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  )
}

export function ProgressTab({ onOpen }: { onOpen: (id: number) => void }) {
  const q = useBadgeProgress()
  if (q.isPending) return <Loading />
  if (q.isError) return <ErrorState error={q.error} onRetry={() => void q.refetch()} />
  if (q.data.progress.length === 0) return <EmptyState icon={Award} title="You’ve earned everything" description="There are no badges left to work toward." />
  const rows = [...q.data.progress].sort((a, b) => b.progress.percentage - a.progress.percentage)
  return (
    <ul className="grid grid-cols-1 gap-3">
      {rows.map(({ badge, progress }) => (
        <li key={badge.id} className="grid grid-cols-1 gap-2 rounded-md border border-line bg-surface p-3">
          <button type="button" onClick={() => onOpen(badge.id)} className="flex items-center gap-3 text-left" aria-label={`${badge.name}: view details`}>
            <span aria-hidden="true" className="text-2xl">{badge.icon}</span>
            <span className="grid min-w-0">
              <span className="font-semibold">{badge.name}</span>
              <span className="text-sm text-muted">{badge.description}</span>
            </span>
          </button>
          <Meter value={progress.percentage} label={`${badge.name} progress`} />
          <p className="text-sm text-muted">{progress.current} of {progress.required} {humanize(progress.type).toLowerCase()} · {progress.remaining} to go</p>
        </li>
      ))}
    </ul>
  )
}

export function TopEarnersTab() {
  const q = useTopEarners()
  if (q.isPending) return <Loading />
  if (q.isError) return <ErrorState error={q.error} onRetry={() => void q.refetch()} />
  if (q.data.length === 0) return <EmptyState icon={Award} title="Nobody has earned badges yet" />
  return (
    <ol className="grid grid-cols-1 gap-2">
      {q.data.map((e) => (
        <li key={e.user.id} className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-line bg-surface px-4 py-3">
          <div className="flex min-w-0 items-center gap-3"><span className="w-6 font-bold tabular-nums">{e.rank}</span><UserLink user={e.user} />{e.is_you ? <span className="text-sm text-muted">you</span> : null}</div>
          <div className="flex items-center gap-3 text-sm"><ReputationBadge level={e.reputation.level.name} /><span className="font-semibold">{e.stats.total_badges} badges</span></div>
        </li>
      ))}
    </ol>
  )
}

export function BadgeDetailsDialog({ id, onClose }: { id: number | undefined; onClose: () => void }) {
  const q = useBadgeDetails(id)
  return (
    <Dialog open={id !== undefined} onOpenChange={(o) => !o && onClose()}>
      <DialogContent title={q.data ? q.data.badge.name : 'Badge'} description={q.data?.badge.description}>
        <div className="grid grid-cols-1 gap-4 overflow-y-auto px-5 pb-5">
          {q.isPending ? <Skeleton className="h-32" /> : q.isError ? <ErrorState compact error={q.error} onRetry={() => void q.refetch()} /> : (
            <>
              <div className="flex flex-wrap items-center gap-2">
                <span aria-hidden="true" className="text-3xl">{q.data.badge.icon}</span>
                <RarityTag rarity={q.data.badge.rarity} />
                <span className="text-sm text-muted">{humanize(q.data.badge.category)} · {formatNumber(q.data.badge.awarded_count)} earned</span>
              </div>
              {q.data.has_earned ? (
                <p className="text-sm font-semibold text-success">You earned this{q.data.earned_at ? ` on ${formatDate(q.data.earned_at)}` : ''}.</p>
              ) : q.data.progress ? (
                <div className="grid grid-cols-1 gap-1">
                  <Meter value={q.data.progress.percentage} label="Your progress" />
                  <p className="text-sm text-muted">{q.data.progress.current} of {q.data.progress.required} {humanize(q.data.progress.type).toLowerCase()} · {q.data.progress.remaining} to go</p>
                </div>
              ) : null}
              {q.data.recent_earners.length > 0 ? (
                <div>
                  <h3 className="mb-2 text-sm font-semibold">Recently earned by</h3>
                  <ul className="grid grid-cols-1 gap-2">
                    {q.data.recent_earners.map((e, i) => (
                      <li key={`${e.username ?? e.name}-${i}`} className="flex items-center justify-between gap-2 text-sm">
                        <span className="flex items-center gap-2"><UserAvatar name={e.name} src={e.avatar} size="xs" />{e.name}</span>
                        <span className="text-muted">{formatDate(e.earned_at)}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              ) : null}
            </>
          )}
        </div>
      </DialogContent>
    </Dialog>
  )
}
