import { Button } from '@/components/ui/button'
import { useUnblockUser } from '../hooks/use-connection-actions'
import type { BlockedUser } from '../types'
import { PersonCard } from './person-card'

export function BlockedCard({ user }: { user: BlockedUser }) {
  const unblock = useUnblockUser()
  return (
    <PersonCard
      user={user}
      actions={<Button size="sm" variant="secondary" loading={unblock.isPending} onClick={() => unblock.mutate(user.id)}>Unblock</Button>}
    />
  )
}
