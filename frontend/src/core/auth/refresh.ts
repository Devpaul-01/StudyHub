import { authApi } from './auth-api'

let inflight: Promise<boolean> | null = null

async function doRefresh(): Promise<boolean> {
  try {
    await authApi.refresh()
    return true
  } catch {
    return false
  }
}

/**
 * Renew the session using the HttpOnly refresh cookie.
 *
 * - Within a tab, concurrent 401s share one in-flight refresh (single-flight).
 * - Across tabs, a Web Lock serialises refreshes so two tabs don't rotate the same refresh token
 *   at the same instant. (The backend also tolerates this with a short grace window.)
 */
export function refreshSession(): Promise<boolean> {
  inflight ??= (async () => {
    try {
      if (typeof navigator !== 'undefined' && 'locks' in navigator) {
        return await navigator.locks.request('studyhub-refresh', doRefresh)
      }
      return await doRefresh()
    } finally {
      inflight = null
    }
  })()
  return inflight
}
