import { Home } from 'lucide-react'
import { EmptyState } from '@/components/ui/empty-state'
import { PageHeader } from '@/components/ui/page-header'
import { useAuth } from '@/core/auth/use-auth'

/** Stand-in for `/`. The feed feature registers a real `/` route, which replaces this one automatically. */
export function HomePlaceholder() {
  const { user } = useAuth()
  return (
    <>
      <PageHeader title={user ? `Welcome, ${user.name.split(' ')[0]}` : 'Welcome'} description="You’re signed in to the new StudyHub shell." />
      <EmptyState
        icon={Home}
        title="Your feed lives here soon"
        description="This page is a placeholder from the shared foundation. The feed feature replaces it by registering its own route for “/”."
      />
    </>
  )
}
