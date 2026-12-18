import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Ban, Check, Clock, UserPlus } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { useCurrentUser } from '@/core/auth/use-auth'
import { acceptConnectionRequest, connectionKeys, sendConnectionRequest } from '../api'
import { useConnectionState } from '../hooks/use-connection-state'

interface ConnectButtonProps {
  userId: number
  size?: 'sm' | 'md'
  className?: string
}

/**
 * State-aware connect control: Connect, Requested, Accept (they asked you first), Connected or
 * Blocked. Every instance on a screen reads the same cached lists, so two buttons for the same
 * person always agree. Renders nothing for the signed-in user.
 */
export function ConnectButton(props: ConnectButtonProps) {
  const me = useCurrentUser()
  // Own cards: no button, and no list requests either.
  if (me.id === props.userId) return null
  return <ConnectControl {...props} />
}

function ConnectControl({ userId, size = 'sm', className }: ConnectButtonProps) {
  const qc = useQueryClient()
  const { state, requestId, isLoading } = useConnectionState(userId)
  const refresh = () => qc.invalidateQueries({ queryKey: connectionKeys.all })

  const connect = useMutation({
    mutationFn: () => sendConnectionRequest(userId),
    onSuccess: (result) => toast.success(result?.is_instant ? "You're now connected" : 'Connection request sent'),
    onSettled: refresh,
  })
  const accept = useMutation({
    mutationFn: (id: number) => acceptConnectionRequest(id),
    onSuccess: () => toast.success("You're now connected"),
    onSettled: refresh,
  })

  const common = { size, className, variant: 'secondary' as const }

  if (state === 'connected') return <Button {...common} disabled><Check aria-hidden="true" />Connected</Button>
  if (state === 'blocked') return <Button {...common} disabled><Ban aria-hidden="true" />Blocked</Button>
  if (state === 'pending_sent') return <Button {...common} disabled><Clock aria-hidden="true" />Requested</Button>
  if (state === 'pending_received' && requestId !== undefined) {
    return <Button {...common} variant="primary" loading={accept.isPending} onClick={() => accept.mutate(requestId)}><Check aria-hidden="true" />Accept request</Button>
  }
  return (
    <Button {...common} loading={connect.isPending} disabled={isLoading} onClick={() => connect.mutate()}>
      <UserPlus aria-hidden="true" />
      Connect
    </Button>
  )
}
