import { Badge } from '@/components/ui/badge'
import type { SuggestionEntry } from '../types'
import { ConnectButton } from './connect-button'
import { MutualsButton } from './mutuals-button'
import { PersonCard } from './person-card'

export function SuggestionCard({ entry }: { entry: SuggestionEntry }) {
  return (
    <PersonCard
      user={entry.user}
      detail={entry.mutuals_count ? <MutualsButton userId={entry.user.id} name={entry.user.name} count={entry.mutuals_count} /> : undefined}
      chips={entry.reasons}
      aside={<Badge tone="primary">{Math.round(entry.match_score)}% match</Badge>}
      actions={<ConnectButton userId={entry.user.id} />}
    />
  )
}
