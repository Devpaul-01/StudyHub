import { PageHeader } from '@/components/ui/page-header'
import { hasRole } from '@/core/auth/permissions'
import { useAuth } from '@/core/auth/use-auth'
import { ModerationQueue } from '../components/moderation-queue'
import { Operations } from '../components/operations'

export function AdminPage() {
  const { user } = useAuth()
  // Mirrors the API's gates, so nobody sees a panel whose requests would be refused.
  return (
    <div className="grid gap-8">
      <PageHeader title="Admin" className="mb-0" />
      {hasRole(user, 'admin', 'moderator') ? <ModerationQueue /> : null}
      {hasRole(user, 'admin', 'system') ? <Operations /> : null}
    </div>
  )
}
