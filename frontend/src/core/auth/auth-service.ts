import { configureApiClient, isApiError } from '@/core/api'
import { readCsrfToken } from '@/core/api/csrf'
import { queryClient } from '@/core/query/query-client'
import { readPushDeviceId } from '@/lib/push-device'
import { authApi } from './auth-api'
import { broadcastAuth, listenAuth } from './channel'
import { refreshSession } from './refresh'
import { useSessionStore } from './session-store'
import type { LoginInput } from './types'

/**
 * Whether a session *might* exist. The `csrf_token` cookie is JS-readable and lives as long as the
 * refresh token, so its absence means nobody is signed in and the first-load network calls can be
 * skipped. A false positive (stale cookie) simply costs one 401.
 */
export function hasSessionHint() {
  return readCsrfToken() !== undefined
}

function clearClientState() {
  queryClient.clear()
}

let initializing: Promise<void> | null = null

/** Resolve the initial auth state. Concurrent calls (React StrictMode, retries) share one request. */
export function initializeSession(): Promise<void> {
  initializing ??= runInitialization().finally(() => {
    initializing = null
  })
  return initializing
}

async function runInitialization(): Promise<void> {
  const store = useSessionStore.getState()
  if (!hasSessionHint()) {
    store.setUnauthenticated()
    return
  }
  try {
    store.setAuthenticated(await authApi.me())
  } catch (e) {
    if (isApiError(e) && (e.kind === 'session_expired' || e.kind === 'unauthenticated' || e.kind === 'registration_incomplete')) {
      useSessionStore.getState().setUnauthenticated()
      return
    }
    // A network or server failure is not a sign-out. Show a retry state instead of the login page.
    useSessionStore.getState().setUnavailable()
    throw e
  }
}

export async function login(input: LoginInput) {
  const result = await authApi.login(input)
  clearClientState() // never show a previous account's cached data
  useSessionStore.getState().setAuthenticated(await authApi.me())
  broadcastAuth({ type: 'login' })
  return result
}

export async function logout() {
  try {
    await authApi.logout(readPushDeviceId(useSessionStore.getState().user?.id))
  } catch {
    // Even if the request fails we still drop local state; the cookies expire on their own.
  }
  useSessionStore.getState().setUnauthenticated()
  clearClientState()
  broadcastAuth({ type: 'logout' })
}

/** Wire the API client and cross-tab events to the session. Call once from `main.tsx`. */
export function startAuth(): () => void {
  configureApiClient({
    refreshSession,
    onSessionExpired: () => {
      // Only a signed-in user "loses" a session. A visitor's failed first-load check is not an expiry.
      if (useSessionStore.getState().status !== 'authenticated') return
      useSessionStore.getState().setExpired()
      clearClientState()
    },
  })

  return listenAuth((msg) => {
    if (msg.type === 'logout') {
      useSessionStore.getState().setUnauthenticated()
      clearClientState()
    } else if (msg.type === 'login' && useSessionStore.getState().status !== 'authenticated') {
      void initializeSession().catch(() => {})
    }
  })
}
