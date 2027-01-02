import { Check, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useAcceptRequest, useCancelRequest, useRejectRequest } from '../hooks/use-connection-actions'
import type { RequestRow } from '../types'
import { MutualsButton } from './mutuals-button'
import { PersonCard } from './person-card'

interface RequestCardProps {
  row: RequestRow
  /** `received`: they asked you. `sent`: you asked them. */
  box: 'received' | 'sent'
}

export function RequestCard({ row, box }: RequestCardProps) {
  const accept = useAcceptRequest()
  const reject = useRejectRequest()
  const cancel = useCancelRequest()
  const busy = accept.isPending || reject.isPending || cancel.isPending
  const mutuals = row.mutuals_count ? <MutualsButton userId={row.user.id} name={row.user.name} count={row.mutuals_count} /> : null

  return (
    <PersonCard
      user={row.user}
      detail={row.time_ago || mutuals ? <>{row.time_ago}{row.time_ago && mutuals ? ' · ' : null}{mutuals}</> : undefined}
      chips={(row.onboarding_details?.subjects ?? []).slice(0, 4)}
      actions={
        box === 'received' ? (
          <>
            <Button size="sm" loading={accept.isPending} disabled={busy} onClick={() => accept.mutate(row.request_id)}>
              <Check aria-hidden="true" />Accept
            </Button>
            <Button size="sm" variant="secondary" loading={reject.isPending} disabled={busy} onClick={() => reject.mutate(row.request_id)}>
              <X aria-hidden="true" />Decline
            </Button>
          </>
        ) : (
          <Button size="sm" variant="secondary" loading={cancel.isPending} disabled={busy} onClick={() => cancel.mutate(row.request_id)}>
            Cancel request
          </Button>
        )
      }
    >
      {row.message ? <blockquote className="border-l-2 border-line pl-3 text-sm break-words">{row.message}</blockquote> : null}
    </PersonCard>
  )
}
