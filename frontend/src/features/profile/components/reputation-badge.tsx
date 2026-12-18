import { Badge } from '@/components/ui/badge'

export interface ReputationBadgeProps {
  /** The backend's `reputation_level` string (Newbie, Learner, Contributor, Expert, Master). Any text is shown as given. */
  level: string | null | undefined
  className?: string
}

/** A user's reputation tier. Marigold is reserved for reputation and streaks, so this uses the accent tone. */
export function ReputationBadge({ level, className }: ReputationBadgeProps) {
  if (!level) return null
  return (
    <Badge tone="accent" className={className}>
      <span className="sr-only">Reputation level: </span>
      {level}
    </Badge>
  )
}
