import { Link } from 'react-router'
import { MessageSquare, Users } from 'lucide-react'
import { paths } from '@/app/paths'
import { Button } from '@/components/ui/button'
import { ConnectButtonWidget, MessageButtonWidget } from './optional-widgets'

/** Connect and message actions for someone else's profile. Uses Agent B's widgets once they exist. */
export function RelationshipActions({ userId }: { userId: number }) {
  return (
    <>
      {ConnectButtonWidget ? (
        <ConnectButtonWidget userId={userId} />
      ) : (
        <Button asChild variant="secondary">
          <Link to={paths.connections}>
            <Users aria-hidden="true" /> Connections
          </Link>
        </Button>
      )}
      {MessageButtonWidget ? (
        <MessageButtonWidget userId={userId} />
      ) : (
        <Button asChild variant="secondary">
          <Link to={paths.conversation(userId)}>
            <MessageSquare aria-hidden="true" /> Message
          </Link>
        </Button>
      )}
    </>
  )
}
