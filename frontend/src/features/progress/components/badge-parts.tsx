import { Check } from 'lucide-react'
import { Badge as Tag } from '@/components/ui/badge'
import { cn } from '@/lib/cn'
import type { Badge } from '../types'

type Tone = 'neutral' | 'success' | 'info' | 'primary' | 'warning'
/** Rarity gets a neutral-to-warm ramp. Marigold is reserved for reputation and streaks, so it is not used here. */
const RARITY_TONE: Record<string, Tone> = { common: 'neutral', uncommon: 'success', rare: 'info', epic: 'primary', legendary: 'warning' }

export const humanize = (s: string) => s.replace(/[_-]/g, ' ').replace(/^./, (c) => c.toUpperCase())
export const RarityTag = ({ rarity }: { rarity: string }) => <Tag tone={RARITY_TONE[rarity.toLowerCase()] ?? 'neutral'}>{humanize(rarity)}</Tag>

interface TileProps {
  badge: Badge
  earned?: boolean
  onOpen?: () => void
  footer?: React.ReactNode
  dim?: boolean
}

/** One badge. Opens its details when `onOpen` is given. */
export function BadgeTile({ badge, earned, onOpen, footer, dim }: TileProps) {
  const body = (
    <>
      <span aria-hidden="true" className="text-3xl leading-none">{badge.icon}</span>
      <span className="grid min-w-0 gap-1">
        <span className="flex flex-wrap items-center gap-2 font-semibold">
          {badge.name}
          <RarityTag rarity={badge.rarity} />
          {earned ? <span className="inline-flex items-center gap-1 text-sm font-medium text-success"><Check className="size-4" aria-hidden="true" /> Earned</span> : null}
        </span>
        <span className="text-sm text-muted">{badge.description}</span>
      </span>
    </>
  )
  return (
    <div className={cn('grid grid-cols-1 gap-2 rounded-md border border-line bg-surface p-3', dim && 'opacity-80')}>
      {onOpen ? (
        <button type="button" onClick={onOpen} aria-label={`${badge.name}: view details`} className="flex items-start gap-3 rounded-sm text-left">{body}</button>
      ) : (
        <div className="flex items-start gap-3">{body}</div>
      )}
      {footer}
    </div>
  )
}
