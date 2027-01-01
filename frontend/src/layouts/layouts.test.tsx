import { QueryClientProvider } from '@tanstack/react-query'
import { act, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { BookOpen, MessageSquare, Shield } from 'lucide-react'
import { createMemoryRouter, RouterProvider } from 'react-router'
import { beforeEach, describe, expect, it } from 'vitest'
import { defineFeature } from '@/app/feature'
import { buildRegistry } from '@/app/registry'
import { RegistryProvider } from '@/app/registry-context'
import { buildRouteTree } from '@/app/router'
import { TooltipProvider } from '@/components/ui/tooltip'
import { useSessionStore } from '@/core/auth/session-store'
import type { CurrentUser } from '@/core/auth/types'
import { queryClient } from '@/core/query/query-client'
import { ThemeProvider } from '@/core/theme/theme'

const user = (role: CurrentUser['role'] = 'student'): CurrentUser => ({
  id: 1, name: 'Alice Codes', username: 'alice_codes', email: 'a@x.edu', email_verified: true, role, status: 'approved',
  reputation: 0, reputation_level: 'Novice', login_streak: 0, total_posts: 0, total_helpful: 0, in_study_session: false,
  joined_at: '2026-01-01T00:00:00', last_active: '2026-01-01T00:00:00',
})

const registry = buildRegistry([
  defineFeature({
    id: 'test',
    appRoutes: [
      { index: true, element: <h1>Feed page</h1>, handle: { title: 'Feed' } },
      { path: '/threads', element: <h1>Threads page</h1> },
      { path: '/boom', Component: () => { throw new Error('kaboom') } },
    ],
    nav: [
      { id: 'test.feed', label: 'Feed', to: '/', icon: BookOpen, order: 100, end: true, mobile: true },
      { id: 'test.threads', label: 'Threads', to: '/threads', icon: MessageSquare, order: 200, mobile: true, useBadge: () => 3 },
      { id: 'test.admin', label: 'Moderation', to: '/mod', icon: Shield, order: 900, section: 'staff', permission: 'moderation.access' },
    ],
    userMenu: [],
    guestRoutes: [{ path: '/login', element: <h1>Sign in page</h1> }],
  }),
])

function renderApp(path: string, reg = registry) {
  const router = createMemoryRouter(buildRouteTree(reg), { initialEntries: [path] })
  render(
    <ThemeProvider>
      <QueryClientProvider client={queryClient}>
        <TooltipProvider>
          <RegistryProvider registry={reg}><RouterProvider router={router} /></RegistryProvider>
        </TooltipProvider>
      </QueryClientProvider>
    </ThemeProvider>,
  )
  return router
}

beforeEach(() => {
  useSessionStore.getState().setAuthenticated(user())
  window.matchMedia ??= ((q: string) => ({ matches: false, media: q, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {}, dispatchEvent: () => false, onchange: null })) as never
})

describe('AppShell focus on navigation', () => {
  const Chat = () => <><h1>Chat page</h1><input aria-label="Message" /></>
  const chatRegistry = buildRegistry([
    defineFeature({
      id: 'chat',
      appRoutes: [
        { path: '/chat', element: <Chat /> },
        { path: '/chat/:id', element: <Chat /> },
        { path: '/other', element: <h1>Other page</h1> },
      ],
    }),
  ])

  it('moves focus to the page after a navigation', async () => {
    const router = renderApp('/chat', chatRegistry)
    await screen.findByRole('heading', { name: 'Chat page' })
    await act(() => router.navigate('/other'))
    expect(screen.getByRole('main')).toHaveFocus()
  })

  it('leaves the person in a field they are typing in when the URL changes around it', async () => {
    const router = renderApp('/chat', chatRegistry)
    const field = await screen.findByRole('textbox', { name: 'Message' })
    await userEvent.click(field)
    // a new chat gets its address once the first reply is saved; the composer stays on screen
    await act(() => router.navigate('/chat/7', { replace: true }))
    await userEvent.keyboard('next question')
    expect(field).toHaveFocus()
    expect(field).toHaveValue('next question')
  })
})

describe('AppShell', () => {
  it('renders registered navigation and marks the current page', async () => {
    renderApp('/')
    const nav = await screen.findByRole('navigation', { name: 'Primary' })
    expect(within(nav).getByRole('link', { name: /feed/i })).toHaveAttribute('aria-current', 'page')
    expect(within(nav).getByRole('link', { name: /threads/i })).not.toHaveAttribute('aria-current')
    expect(await screen.findByRole('heading', { name: 'Feed page' })).toBeInTheDocument()
  })

  it('shows badges supplied by a feature hook', async () => {
    renderApp('/')
    const nav = await screen.findByRole('navigation', { name: 'Primary' })
    expect(within(nav).getByLabelText('3 new')).toBeInTheDocument()
  })

  it('hides staff navigation from students but shows it to moderators', async () => {
    renderApp('/')
    const nav = await screen.findByRole('navigation', { name: 'Primary' })
    expect(within(nav).queryByRole('link', { name: /moderation/i })).toBeNull()
    useSessionStore.getState().setAuthenticated(user('moderator'))
    expect(await within(nav).findByRole('link', { name: /moderation/i })).toBeInTheDocument()
  })

  it('sets the document title from route handles', async () => {
    renderApp('/')
    await screen.findByRole('heading', { name: 'Feed page' })
    expect(document.title).toBe('Feed · StudyHub')
  })

  it('renders a 404 inside the shell for unknown paths', async () => {
    renderApp('/nope')
    expect(await screen.findByText(/can.t find that page/i)).toBeInTheDocument()
    expect(screen.getByRole('navigation', { name: 'Primary' })).toBeInTheDocument()
  })

  it('contains a crashing page so the shell stays usable', async () => {
    const spy = (await import('vitest')).vi.spyOn(console, 'error').mockImplementation(() => {})
    renderApp('/boom')
    expect(await screen.findByRole('alert')).toBeInTheDocument()
    expect(screen.getByRole('navigation', { name: 'Primary' })).toBeInTheDocument()
    spy.mockRestore()
  })

  it('opens the navigation drawer from the menu button and closes it on Escape', async () => {
    renderApp('/')
    await screen.findByRole('heading', { name: 'Feed page' })
    const u = userEvent.setup()
    await u.click(screen.getByRole('button', { name: 'Open navigation' }))
    expect(await screen.findByRole('dialog', { name: 'Navigation' })).toBeInTheDocument()
    await u.keyboard('{Escape}')
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('provides a skip link and a focusable main landmark', async () => {
    renderApp('/')
    expect(await screen.findByRole('link', { name: /skip to content/i })).toHaveAttribute('href', '#main')
    expect(screen.getByRole('main')).toHaveAttribute('tabindex', '-1')
  })

  it('shows a quick-links bar with up to four mobile destinations plus More', async () => {
    renderApp('/')
    const quick = await screen.findByRole('navigation', { name: 'Quick links' })
    expect(within(quick).getAllByRole('link')).toHaveLength(2)
    expect(within(quick).getByRole('button', { name: /more/i })).toBeInTheDocument()
  })
})

describe('routing zones', () => {
  it('sends visitors to login with next preserved', async () => {
    useSessionStore.getState().setUnauthenticated()
    const router = renderApp('/threads')
    await screen.findByRole('heading', { name: 'Sign in page' })
    expect(router.state.location.pathname).toBe('/login')
    expect(router.state.location.search).toBe('?next=%2Fthreads')
  })
})

it('does not loop forever when no login route is registered', async () => {
  useSessionStore.getState().setUnauthenticated()
  const bare = buildRegistry([defineFeature({ id: 'bare', appRoutes: [{ index: true, element: <p>x</p> }] })])
  const router = createMemoryRouter(buildRouteTree(bare), { initialEntries: ['/'] })
  render(<RegistryProvider registry={bare}><RouterProvider router={router} /></RegistryProvider>)
  expect(await screen.findByRole('alert')).toHaveTextContent(/sign-in page is not available/i)
})

describe('legacy redirects', () => {
  it('sends an old server-rendered URL to its new path, keeping params and query', async () => {
    const reg = buildRegistry([
      defineFeature({
        id: 'posts',
        appRoutes: [{ path: '/posts/:id', element: <h1>Post page</h1> }],
        legacyRedirects: [{ from: '/student/posts/:id', to: '/posts/:id' }],
      }),
    ])
    useSessionStore.getState().setAuthenticated(user())
    const router = renderApp('/student/posts/42?comment=7#c7', reg)
    expect(await screen.findByRole('heading', { name: 'Post page' })).toBeInTheDocument()
    expect(router.state.location.pathname + router.state.location.search + router.state.location.hash).toBe('/posts/42?comment=7#c7')
  })
})
