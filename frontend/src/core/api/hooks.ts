/**
 * The API client does not know about the auth store (that would be a circular dependency).
 * The auth module registers these callbacks once at start-up.
 */
export interface ApiClientHooks {
  /** Try to renew the session. Resolve true if the request can be retried with fresh cookies. */
  refreshSession: () => Promise<boolean>
  /** Called once when the session is definitively gone (refresh failed). */
  onSessionExpired: () => void
}

let hooks: ApiClientHooks = {
  refreshSession: async () => false,
  onSessionExpired: () => {},
}

export function configureApiClient(next: ApiClientHooks) {
  hooks = next
}

export function getApiClientHooks() {
  return hooks
}
