import { MessageSquare } from 'lucide-react'
import { Link } from 'react-router'
import { paths } from '@/app/paths'
import { Button } from '@/components/ui/button'
import { useCurrentUser } from '@/core/auth/use-auth'

interface MessageButtonProps {
  userId: number
  size?: 'sm' | 'md'
  className?: string
}

/** Opens the direct-message conversation with a user. Renders nothing for the signed-in user. */
export function MessageButton({ userId, size = 'sm', className }: MessageButtonProps) {
  const me = useCurrentUser()
  if (me.id === userId) return null
  return (
    <Button asChild variant="secondary" size={size} className={className}>
      <Link to={paths.conversation(userId)}>
        <MessageSquare aria-hidden="true" />
        Message
      </Link>
    </Button>
  )
}
