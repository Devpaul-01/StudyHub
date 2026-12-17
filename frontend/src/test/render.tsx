import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, type RenderResult } from '@testing-library/react'
import type { ReactElement } from 'react'
import { createMemoryRouter, RouterProvider } from 'react-router'
import { TooltipProvider } from '@/components/ui/tooltip'
import { useSessionStore } from '@/core/auth/session-store'
import type { CurrentUser } from '@/core/auth/types'
import { ThemeProvider } from '@/core/theme/theme'

/** A complete, approved student. Override only what the test cares about. */
export function makeUser(overrides: Partial<CurrentUser> = {}): CurrentUser {
  return {
    id: 1,
    name: 'Alice Codes',
    username: 'alice_codes',
    email: 'alice@example.edu',
    email_verified: true,
    role: 'student',
    status: 'approved',
    reputation: 0,
    reputation_level: 'Novice',
    login_streak: 0,
    total_posts: 0,
    total_helpful: 0,
    in_study_session: false,
    joined_at: '2026-01-01T00:00:00',
    last_active: '2026-01-01T00:00:00',
    ...overrides,
  }
}

/** A query client for tests: no retries, no garbage collection, so failures surface immediately. */
export function makeTestQueryClient() {
  return new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity }, mutations: { retry: false } } })
}

interface Options {
  /** The URL the test starts on. Default `/`. */
  route?: string
  /** The route pattern `ui` is mounted at, so `useParams` works: `path: '/posts/:postId'`. Default: matches everything. */
  path?: string
  /** Signed-in user. `null` renders as a visitor. Default: `makeUser()`. */
  user?: CurrentUser | null
  queryClient?: QueryClient
}

/**
 * Render a page the way the app does: theme, TanStack Query, tooltips, a memory router and a seeded
 * session. Network calls go through the shared MSW server, so register handlers with `server.use()`.
 */
export function renderWithProviders(ui: ReactElement, { route = '/', path = '*', user = makeUser(), queryClient = makeTestQueryClient() }: Options = {}) {
  const store = useSessionStore.getState()
  if (user) store.setAuthenticated(user)
  else store.setUnauthenticated()

  const router = createMemoryRouter([{ path, element: ui }], { initialEntries: [route] })
  const result: RenderResult = render(
    <ThemeProvider>
      <QueryClientProvider client={queryClient}>
        <TooltipProvider>
          <RouterProvider router={router} />
        </TooltipProvider>
      </QueryClientProvider>
    </ThemeProvider>,
  )
  return { ...result, router, queryClient }
}
