import { render, screen } from '@testing-library/react'
import { http, HttpResponse } from 'msw'
import { createMemoryRouter, RouterProvider } from 'react-router'
import { beforeEach, describe, expect, it } from 'vitest'
import { API, server } from '@/test/server'
import { api } from '@/core/api'
import { queryClient } from '@/core/query/query-client'
import { initializeSession, login, logout, startAuth } from './auth-service'
import { PublicOnly, RequireAuth, RequirePermission } from './guards'
import { hasPermission, hasRole, isRegistrationComplete } from './permissions'
import { useSessionStore } from './session-store'
import type { CurrentUser } from './types'

const user = (over: Partial<CurrentUser> = {}): CurrentUser => ({
  id: 1, name: 'Alice Codes', username: 'alice_codes', email: 'a@x.edu', email_verified: true, role: 'student', status: 'approved',
  reputation: 10, reputation_level: 'Novice', login_streak: 1, total_posts: 0, total_helpful: 0, in_study_session: false,
  joined_at: '2026-01-01T00:00:00', last_active: '2026-01-01T00:00:00', ...over,
})
const me = (u: CurrentUser) => http.get(`${API}/student/users/me`, () => HttpResponse.json({ status: 'success', data: { user: u } }))

let stop: () => void
beforeEach(() => {
  stop?.()
  stop = startAuth()
  useSessionStore.setState({ status: 'initializing', user: null })
  queryClient.clear()
  document.cookie = 'csrf_token=; max-age=0'
})

describe('permissions', () => {
  it('maps roles to capabilities', () => {
    expect(hasPermission(user({ role: 'student' }), 'admin.access')).toBe(false)
    expect(hasPermission(user({ role: 'moderator' }), 'moderation.access')).toBe(true)
    expect(hasPermission(user({ role: 'admin' }), 'admin.access')).toBe(true)
    expect(hasPermission(null, 'app.use')).toBe(false)
    expect(hasRole(user({ role: 'admin' }), 'admin', 'moderator')).toBe(true)
  })
  it('treats only approved accounts as registered', () => {
    expect(isRegistrationComplete(user())).toBe(true)
    expect(isRegistrationComplete(user({ status: 'pending_username' }))).toBe(false)
  })
})

describe('session initialisation', () => {
  it('skips the network entirely when there is no session hint', async () => {
    // No handler registered: an actual request would fail the test (onUnhandledFrame: error).
    await initializeSession()
    expect(useSessionStore.getState().status).toBe('unauthenticated')
  })

  it('loads the current user when a session hint exists', async () => {
    document.cookie = 'csrf_token=abc'
    server.use(me(user()))
    await initializeSession()
    expect(useSessionStore.getState()).toMatchObject({ status: 'authenticated', user: { username: 'alice_codes' } })
  })

  it('refreshes transparently when the access token has expired', async () => {
    document.cookie = 'csrf_token=abc'
    let meCalls = 0
    server.use(
      http.get(`${API}/student/users/me`, () => {
        meCalls += 1
        return meCalls === 1
          ? HttpResponse.json({ status: 'error', message: 'Token expired. Please refresh your session.' }, { status: 401 })
          : HttpResponse.json({ status: 'success', data: { user: user() } })
      }),
      http.post(`${API}/student/refresh-token`, () => HttpResponse.json({ status: 'success', data: { user: { id: 1 } } })),
    )
    await initializeSession()
    expect(useSessionStore.getState().status).toBe('authenticated')
  })

  it('becomes unauthenticated (not expired) when a visitor has a stale hint', async () => {
    document.cookie = 'csrf_token=stale'
    server.use(
      http.get(`${API}/student/users/me`, () => HttpResponse.json({ status: 'error', message: 'Authentication required.' }, { status: 401 })),
      http.post(`${API}/student/refresh-token`, () => HttpResponse.json({ status: 'error', message: 'Refresh token not found' }, { status: 400 })),
    )
    await initializeSession()
    expect(useSessionStore.getState().status).toBe('unauthenticated')
  })

  it('shows "unavailable" rather than signing out when the server is down', async () => {
    document.cookie = 'csrf_token=abc'
    server.use(http.get(`${API}/student/users/me`, () => new HttpResponse(null, { status: 500 })))
    await expect(initializeSession()).rejects.toBeDefined()
    expect(useSessionStore.getState().status).toBe('unavailable')
  })
})

describe('login and logout', () => {
  it('logs in, loads the user, and clears stale cache', async () => {
    queryClient.setQueryData(['posts'], 'previous account data')
    server.use(
      http.post(`${API}/student/login`, async ({ request }) => {
        expect(await request.json()).toEqual({ username_or_email: 'alice', password: 'pw' })
        return HttpResponse.json({ status: 'success', data: { user: { id: 1 }, redirect: '/student/profile/homepage' } })
      }),
      me(user()),
    )
    await login({ username_or_email: 'alice', password: 'pw' })
    expect(useSessionStore.getState().status).toBe('authenticated')
    expect(queryClient.getQueryData(['posts'])).toBeUndefined()
  })

  it('surfaces bad credentials as an ApiError with the backend message', async () => {
    server.use(http.post(`${API}/student/login`, () => HttpResponse.json({ status: 'error', message: 'Invalid credentials' }, { status: 400 })))
    await expect(login({ username_or_email: 'a', password: 'b' })).rejects.toMatchObject({ message: 'Invalid credentials', kind: 'validation' })
    expect(useSessionStore.getState().status).toBe('initializing')
  })

  it('logs out locally even if the request fails', async () => {
    useSessionStore.getState().setAuthenticated(user())
    queryClient.setQueryData(['x'], 1)
    server.use(http.post(`${API}/student/logout`, () => HttpResponse.error()))
    await logout()
    expect(useSessionStore.getState().status).toBe('unauthenticated')
    expect(queryClient.getQueryData(['x'])).toBeUndefined()
  })

  it('tells the server which device is logging out so the others keep their push notifications', async () => {
    useSessionStore.getState().setAuthenticated(user())
    localStorage.setItem(`push-device:${user().id}`, '7')
    let body: unknown
    server.use(http.post(`${API}/student/logout`, async ({ request }) => ((body = await request.json()), HttpResponse.json({ status: 'success' }))))
    await logout()
    expect(body).toEqual({ push_device_id: 7 })
  })

  it('sends no device id when this browser never registered for push', async () => {
    localStorage.clear()
    useSessionStore.getState().setAuthenticated(user())
    let body: unknown
    server.use(http.post(`${API}/student/logout`, async ({ request }) => ((body = await request.json()), HttpResponse.json({ status: 'success' }))))
    await logout()
    expect(body).toEqual({})
  })
})

describe('session expiry during use', () => {
  it('moves an authenticated user to "expired" and clears the cache when refresh fails', async () => {
    useSessionStore.getState().setAuthenticated(user())
    queryClient.setQueryData(['x'], 1)
    server.use(
      http.get(`${API}/student/posts/feed`, () => HttpResponse.json({ status: 'error', message: 'Token expired.' }, { status: 401 })),
      http.post(`${API}/student/refresh-token`, () => HttpResponse.json({ status: 'error', message: 'expired' }, { status: 400 })),
    )
    await api.get('/student/posts/feed').catch(() => undefined)
    expect(useSessionStore.getState().status).toBe('expired')
    expect(queryClient.getQueryData(['x'])).toBeUndefined()
  })

  it('shares one refresh between concurrent 401s', async () => {
    useSessionStore.getState().setAuthenticated(user())
    let refreshes = 0
    const failedOnce = new Set<string>()
    server.use(
      http.get(`${API}/student/a`, () => (failedOnce.has('a') ? HttpResponse.json({ status: 'success', data: 1 }) : (failedOnce.add('a'), HttpResponse.json({ status: 'error', message: 'x' }, { status: 401 })))),
      http.get(`${API}/student/b`, () => (failedOnce.has('b') ? HttpResponse.json({ status: 'success', data: 2 }) : (failedOnce.add('b'), HttpResponse.json({ status: 'error', message: 'x' }, { status: 401 })))),
      http.post(`${API}/student/refresh-token`, async () => {
        refreshes += 1
        await new Promise((r) => setTimeout(r, 30))
        return HttpResponse.json({ status: 'success' })
      }),
    )
    expect(await Promise.all([api.get('/student/a'), api.get('/student/b')])).toEqual([1, 2])
    expect(refreshes).toBe(1)
  })
})

function renderRoutes(initial: string) {
  const router = createMemoryRouter(
    [
      { path: '/login', element: <PublicOnly />, children: [{ index: true, element: <p>login page</p> }] },
      { path: '/complete-registration', element: <p>finish registration</p> },
      {
        element: <RequireAuth />,
        children: [
          { path: '/', element: <p>home</p> },
          { path: '/secret', element: <p>secret</p> },
          { element: <RequirePermission permission="admin.access" />, children: [{ path: '/admin', element: <p>admin area</p> }] },
        ],
      },
    ],
    { initialEntries: [initial] },
  )
  render(<RouterProvider router={router} />)
  return router
}

describe('route guards', () => {
  it('shows a loader while the session is resolving', () => {
    renderRoutes('/secret')
    expect(screen.getByRole('status')).toBeInTheDocument()
  })

  it('redirects visitors to login and remembers where they were going', async () => {
    useSessionStore.getState().setUnauthenticated()
    const router = renderRoutes('/secret?tab=1')
    expect(await screen.findByText('login page')).toBeInTheDocument()
    expect(router.state.location.search).toBe('?next=%2Fsecret%3Ftab%3D1')
  })

  it('flags an expired session on the login redirect', async () => {
    useSessionStore.getState().setExpired()
    const router = renderRoutes('/secret')
    await screen.findByText('login page')
    expect(new URLSearchParams(router.state.location.search).get('reason')).toBe('expired')
  })

  it('lets approved users through', async () => {
    useSessionStore.getState().setAuthenticated(user())
    renderRoutes('/secret')
    expect(await screen.findByText('secret')).toBeInTheDocument()
  })

  it('sends users with unfinished registration to complete it', async () => {
    useSessionStore.getState().setAuthenticated(user({ status: 'pending_username' }))
    renderRoutes('/secret')
    expect(await screen.findByText('finish registration')).toBeInTheDocument()
  })

  it('bounces signed-in users away from login to their destination', async () => {
    useSessionStore.getState().setAuthenticated(user())
    renderRoutes('/login?next=%2Fsecret')
    expect(await screen.findByText('secret')).toBeInTheDocument()
  })

  it('ignores an unsafe next parameter', async () => {
    useSessionStore.getState().setAuthenticated(user())
    renderRoutes('/login?next=https%3A%2F%2Fevil.example')
    expect(await screen.findByText('home')).toBeInTheDocument()
  })

  it('blocks non-admins from permission-gated routes but allows admins', async () => {
    useSessionStore.getState().setAuthenticated(user())
    renderRoutes('/admin')
    expect(await screen.findByRole('alert')).toHaveTextContent(/don.t have access/i)
  })

  it('allows admins into permission-gated routes', async () => {
    useSessionStore.getState().setAuthenticated(user({ role: 'admin' }))
    renderRoutes('/admin')
    expect(await screen.findByText('admin area')).toBeInTheDocument()
  })

  it('offers a retry when the server is unreachable instead of showing the login page', async () => {
    useSessionStore.getState().setUnavailable()
    renderRoutes('/secret')
    expect(await screen.findByRole('button', { name: /try again/i })).toBeInTheDocument()
  })
})
