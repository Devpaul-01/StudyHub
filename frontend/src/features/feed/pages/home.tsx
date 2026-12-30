import { Navigate } from 'react-router'
import { paths } from '@/app/paths'
import { useAuth } from '@/core/auth/use-auth'
import { FeedPage } from './feed'

/** Staff accounts cannot read the student feed, so their home is the admin panel. */
export function HomePage() {
  const { user } = useAuth()
  return user && user.role !== 'student' ? <Navigate to={paths.admin} replace /> : <FeedPage />
}
