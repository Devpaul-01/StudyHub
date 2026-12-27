import { ConnectButton } from '@/features/connections/public'
import { MessageButton } from '@/features/messages/public'

/** Connect and message actions for someone else's profile. Each widget works out its own state. */
export function RelationshipActions({ userId }: { userId: number }) {
  return (
    <>
      <ConnectButton userId={userId} size="md" />
      <MessageButton userId={userId} size="md" />
    </>
  )
}
