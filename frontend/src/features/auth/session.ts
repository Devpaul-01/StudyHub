import { initializeSession } from '@/core/auth/auth-service'
import { useSessionStore } from '@/core/auth/session-store'

/**
 * Pick up the session the server just created (verify-email and complete-registration set the
 * cookies) so the guards and `useAuth()` see the user. A network failure leaves the store in its
 * "unavailable" state, which the guards already present with a retry.
 */
export async function adoptServerSession() {
  try {
    await initializeSession()
  } catch {
    // handled by the store's `unavailable` state
  }
  return useSessionStore.getState().user
}
