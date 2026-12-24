import { Link } from 'react-router'
import { Flame, Pin, PinOff } from 'lucide-react'
import type { ReactNode } from 'react'
import { paths } from '@/app/paths'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardBody, CardHeader, CardTitle } from '@/components/ui/card'
import { formatDate, formatNumber, formatRelativeTime } from '@/lib/format'
import type { ProfileBadge, ProfilePost, ProfileThread, PublicProfile } from '../types'

export function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>{title}</CardTitle>
      </CardHeader>
      <CardBody>{children}</CardBody>
    </Card>
  )
}

export function StatGrid({ stats }: { stats: PublicProfile['stats'] }) {
  const items = [
    ['Posts', stats.total_posts],
    ['Comments', stats.total_comments],
    ['Threads', stats.total_threads],
    ['Helpful', stats.total_helpful],
  ] as const
  return (
    <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
      {items.map(([label, value]) => (
        <div key={label} className="rounded-md border border-line bg-surface px-4 py-3">
          <dt className="text-sm text-muted">{label}</dt>
          <dd className="text-2xl font-bold">{formatNumber(value)}</dd>
        </div>
      ))}
    </dl>
  )
}

export function StreakBadge({ days }: { days: number | null | undefined }) {
  if (!days) return null
  return (
    <Badge tone="accent">
      <Flame aria-hidden="true" /> {days}-day streak
    </Badge>
  )
}

export function TagList({ items, empty }: { items: string[]; empty: string }) {
  if (items.length === 0) return <p className="text-sm text-muted">{empty}</p>
  return (
    <ul className="flex flex-wrap gap-2">
      {items.map((item) => (
        <li key={item}>
          <Badge tone="primary">{item}</Badge>
        </li>
      ))}
    </ul>
  )
}

const RARITY_TONE: Record<string, 'neutral' | 'success' | 'info' | 'primary' | 'warning'> = {
  common: 'neutral',
  uncommon: 'success',
  rare: 'info',
  epic: 'primary',
  legendary: 'warning',
}

export function BadgeList({ badges }: { badges: ProfileBadge[] }) {
  if (badges.length === 0) return <p className="text-sm text-muted">No badges earned yet.</p>
  return (
    <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2">
      {badges.map((b) => (
        <li key={b.id} className="flex items-start gap-3 rounded-md border border-line p-3">
          <span aria-hidden="true" className="text-2xl leading-none">{b.icon}</span>
          <div className="min-w-0">
            <p className="flex flex-wrap items-center gap-2 font-semibold">
              {b.name}
              <Badge tone={RARITY_TONE[b.rarity.toLowerCase()] ?? 'neutral'}>{b.rarity}</Badge>
            </p>
            <p className="text-sm text-muted">{b.description}</p>
            <p className="text-xs text-muted">Earned {formatDate(b.earned_at)}</p>
          </div>
        </li>
      ))}
    </ul>
  )
}

interface PostListProps {
  posts: ProfilePost[]
  /** Present only on your own profile: shows the pin control. */
  onTogglePin?: (post: ProfilePost) => void
  pendingId?: number
  /** Private profiles expose no engagement counts. */
  hideCounts?: boolean
}

export function PostList({ posts, onTogglePin, pendingId, hideCounts }: PostListProps) {
  if (posts.length === 0) return <p className="text-sm text-muted">No posts yet.</p>
  return (
    <ul className="grid divide-y divide-line">
      {posts.map((p) => (
        <li key={p.id} className="flex items-center justify-between gap-3 py-3 first:pt-0 last:pb-0">
          <div className="min-w-0">
            <Link to={paths.post(p.id)} className="font-semibold hover:underline underline-offset-4">
              {p.is_pinned ? <Pin aria-label="Pinned" className="mr-1 inline size-4 text-muted" /> : null}
              {p.title}
            </Link>
            <p className="text-sm text-muted">
              {p.post_type} · {formatRelativeTime(p.posted_at)}
              {hideCounts ? '' : ` · ${formatNumber(p.likes_count)} likes · ${formatNumber(p.comments_count)} comments`}
            </p>
          </div>
          {onTogglePin ? (
            <Button
              variant="ghost"
              size="sm"
              loading={pendingId === p.id}
              aria-label={p.is_pinned ? `Unpin ${p.title}` : `Pin ${p.title}`}
              onClick={() => onTogglePin(p)}
            >
              {p.is_pinned ? <PinOff aria-hidden="true" /> : <Pin aria-hidden="true" />}
              {p.is_pinned ? 'Unpin' : 'Pin'}
            </Button>
          ) : null}
        </li>
      ))}
    </ul>
  )
}

export function ThreadList({ threads }: { threads: ProfileThread[] }) {
  if (threads.length === 0) return <p className="text-sm text-muted">Not in any threads yet.</p>
  return (
    <ul className="grid divide-y divide-line">
      {threads.map((t) => (
        <li key={t.id} className="py-3 first:pt-0 last:pb-0">
          <Link to={paths.thread(t.id)} className="font-semibold hover:underline underline-offset-4">{t.title}</Link>
          <p className="text-sm text-muted">
            {t.member_count} {t.member_count === 1 ? 'member' : 'members'} · active {formatRelativeTime(t.last_activity)}
          </p>
        </li>
      ))}
    </ul>
  )
}
