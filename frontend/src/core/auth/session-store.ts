import { create } from 'zustand'
import type { CurrentUser, SessionStatus } from './types'

interface SessionState {
  status: SessionStatus
  user: CurrentUser | null
  setAuthenticated: (user: CurrentUser) => void
  setUnauthenticated: () => void
  setExpired: () => void
  setUnavailable: () => void
  patchUser: (patch: Partial<CurrentUser>) => void
}

/**
 * Who is signed in. This is the only client-held "server" fact in the app: everything else the
 * server owns lives in TanStack Query. Read it with `useAuth()`, not directly.
 */
export const useSessionStore = create<SessionState>((set) => ({
  status: 'initializing',
  user: null,
  setAuthenticated: (user) => set({ status: 'authenticated', user }),
  setUnauthenticated: () => set({ status: 'unauthenticated', user: null }),
  setExpired: () => set({ status: 'expired', user: null }),
  setUnavailable: () => set({ status: 'unavailable', user: null }),
  patchUser: (patch) => set((s) => (s.user ? { user: { ...s.user, ...patch } } : s)),
}))
