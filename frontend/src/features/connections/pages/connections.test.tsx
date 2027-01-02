import { act, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { EventEmitter } from 'node:events'
import { http, HttpResponse } from 'msw'
import type { Socket } from 'socket.io-client'
import { describe, expect, it } from 'vitest'
import { RealtimeProvider } from '@/core/realtime/realtime'
import { renderWithProviders } from '@/test/render'
import { API, server } from '@/test/server'
import type { ConnectionUser } from '../types'
import { ConnectionsRealtime } from '../components/connections-realtime'
import { ConnectionsPage } from './connections'

const person = (id: number, extra: Partial<ConnectionUser> = {}): ConnectionUser => ({ id, username: `user${id}`, name: `User ${id}`, avatar: null, ...extra })
const page = <T,>(data: T[], extra: object = {}) => HttpResponse.json({ status: 'success', data, total: data.length, has_more: false, next_cursor: null, ...extra })
const empty = () => page([])

/** Quiet defaults for every endpoint the page or its ConnectButtons touch. */
function baseline() {
  server.use(
    http.get(`${API}/student/connections/list`, empty),
    http.get(`${API}/student/connections/requests/received`, empty),
    http.get(`${API}/student/connections/requests/sent`, empty),
    http.get(`${API}/student/connections/blocked/list`, () => HttpResponse.json({ status: 'success', data: { blocked_users: [], total: 0 } })),
    http.get(`${API}/student/connections/requests/received/count`, () => HttpResponse.json({ status: 'success', data: { pending: 0, unseen: 0 } })),
    http.post(`${API}/student/connections/status`, async ({ request }) => {
      const { user_ids } = (await request.json()) as { user_ids: number[] }
      return HttpResponse.json({ status: 'success', data: { statuses: Object.fromEntries(user_ids.map((id) => [id, { state: 'none' }])) } })
    }),
  )
}

describe('ConnectionsPage: connections tab', () => {
  it('lists connections and filters them by name', async () => {
    baseline()
    server.use(
      http.get(`${API}/student/connections/list`, () =>
        page([
          { id: 1, user: person(7, { name: 'Ada Lovelace', department: 'Maths' }), shared_threads: 2 },
          { id: 2, user: person(8, { name: 'Grace Hopper' }) },
        ]),
      ),
    )
    renderWithProviders(<ConnectionsPage />, { route: '/connections' })

    expect(await screen.findByRole('link', { name: 'Ada Lovelace' })).toHaveAttribute('href', '/u/user7')
    expect(screen.getByText('2 shared threads')).toBeInTheDocument()
    expect(screen.getAllByRole('link', { name: 'Message' })[0]).toHaveAttribute('href', '/messages/7')

    await userEvent.type(screen.getByRole('searchbox', { name: 'Search your connections' }), 'grace')
    await waitFor(() => expect(screen.queryByRole('link', { name: 'Ada Lovelace' })).not.toBeInTheDocument())
    expect(screen.getByRole('link', { name: 'Grace Hopper' })).toBeInTheDocument()
  })

  it('shows an empty state that points to suggestions', async () => {
    baseline()
    renderWithProviders(<ConnectionsPage />, { route: '/connections' })
    expect(await screen.findByText('No connections yet')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'See suggestions' })).toBeInTheDocument()
  })

  it('shows an error with retry when the list fails, and recovers', async () => {
    baseline()
    let fail = true
    server.use(
      http.get(`${API}/student/connections/list`, () =>
        fail ? HttpResponse.json({ status: 'error', message: 'down' }, { status: 500 }) : page([{ id: 1, user: person(7, { name: 'Ada Lovelace' }) }]),
      ),
    )
    renderWithProviders(<ConnectionsPage />, { route: '/connections' })

    const retry = await screen.findByRole('button', { name: 'Try again' })
    fail = false
    await userEvent.click(retry)
    expect(await screen.findByRole('link', { name: 'Ada Lovelace' })).toBeInTheDocument()
  })

  it('removes a connection after confirmation', async () => {
    baseline()
    let removed = 0
    server.use(
      http.get(`${API}/student/connections/list`, () => page([{ id: 1, user: person(7, { name: 'Ada Lovelace' }) }])),
      http.delete(`${API}/student/connections/remove/7`, () => {
        removed += 1
        return HttpResponse.json({ status: 'success' })
      }),
    )
    renderWithProviders(<ConnectionsPage />, { route: '/connections' })

    await userEvent.click(await screen.findByRole('button', { name: 'More actions for Ada Lovelace' }))
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Remove connection' }))
    const dialog = await screen.findByRole('alertdialog')
    expect(removed).toBe(0)
    await userEvent.click(within(dialog).getByRole('button', { name: 'Remove' }))

    await waitFor(() => expect(removed).toBe(1))
  })
})

describe('ConnectionsPage: requests tab', () => {
  it('accepts a received request, and marks it seen once shown', async () => {
    baseline()
    let seen = 0
    let accepted = 0
    server.use(
      http.get(`${API}/student/connections/requests/received/count`, () => HttpResponse.json({ status: 'success', data: { pending: 2, unseen: seen ? 0 : 2 } })),
      http.get(`${API}/student/connections/requests/received`, () =>
        page([{ request_id: 12, user: person(7, { name: 'Ada Lovelace' }), message: 'Study together?', time_ago: '2h ago', mutuals_count: 3 }]),
      ),
      http.post(`${API}/student/connections/mark-received-seen`, () => {
        seen += 1
        return HttpResponse.json({ status: 'success' })
      }),
      http.post(`${API}/student/connections/accept/12`, () => {
        accepted += 1
        return HttpResponse.json({ status: 'success' })
      }),
    )
    renderWithProviders(<ConnectionsPage />, { route: '/connections?tab=requests' })

    expect(await screen.findByText('Study together?')).toBeInTheDocument()
    // The badge counts every request still waiting, so being seen does not clear it.
    expect(await screen.findByLabelText('2 pending')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '3 mutual connections' }).parentElement).toHaveTextContent('2h ago · 3 mutual connections')
    await waitFor(() => expect(seen).toBe(1))

    await userEvent.click(screen.getByRole('button', { name: 'Accept' }))
    await waitFor(() => expect(accepted).toBe(1))
    expect(seen).toBe(1)
  })

  it('declines a request and cancels a sent one', async () => {
    baseline()
    const calls: string[] = []
    server.use(
      http.get(`${API}/student/connections/requests/received`, () => page([{ request_id: 5, user: person(7, { name: 'Ada Lovelace' }) }])),
      http.get(`${API}/student/connections/requests/sent`, () => page([{ request_id: 6, user: person(8, { name: 'Grace Hopper' }) }])),
      http.post(`${API}/student/connections/reject/5`, () => (calls.push('reject'), HttpResponse.json({ status: 'success' }))),
      http.delete(`${API}/student/connections/cancel/6`, () => (calls.push('cancel'), HttpResponse.json({ status: 'success' }))),
    )
    renderWithProviders(<ConnectionsPage />, { route: '/connections?tab=requests' })

    await userEvent.click(await screen.findByRole('button', { name: 'Decline' }))
    await waitFor(() => expect(calls).toEqual(['reject']))

    await userEvent.click(screen.getByRole('button', { name: 'Sent' }))
    await userEvent.click(await screen.findByRole('button', { name: 'Cancel request' }))
    await waitFor(() => expect(calls).toEqual(['reject', 'cancel']))
  })

  it('shows an empty state when nothing is waiting', async () => {
    baseline()
    renderWithProviders(<ConnectionsPage />, { route: '/connections?tab=requests' })
    expect(await screen.findByText('No requests waiting')).toBeInTheDocument()
  })
})

describe('ConnectionsPage: suggestions and blocked tabs', () => {
  it('groups suggestions into study partners and mentors', async () => {
    baseline()
    const entry = (id: number, category: 'study_partner' | 'mentor') => ({ category, user: person(id, { name: `Person ${id}` }), mutuals_count: 1, match_score: 82.4, reasons: ['Both study Physics'] })
    server.use(
      http.get(`${API}/student/connections/suggestions`, () =>
        HttpResponse.json({ status: 'success', data: { study_partners: [entry(7, 'study_partner')], mentors: [entry(8, 'mentor')], total: 2 } }),
      ),
    )
    renderWithProviders(<ConnectionsPage />, { route: '/connections?tab=suggestions' })

    expect(await screen.findByRole('heading', { name: 'Study partners' })).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'Mentors' })).toBeInTheDocument()
    expect(screen.getAllByText('82% match')).toHaveLength(2)
    expect((await screen.findAllByRole('button', { name: 'Connect' })).length).toBe(2)
  })

  it('unblocks a user', async () => {
    baseline()
    let unblocked = 0
    server.use(
      http.get(`${API}/student/connections/blocked/list`, () => HttpResponse.json({ status: 'success', data: { blocked_users: [person(9, { name: 'Blocked Person' })], total: 1 } })),
      http.post(`${API}/student/connections/unblock/9`, () => (unblocked++, HttpResponse.json({ status: 'success' }))),
    )
    renderWithProviders(<ConnectionsPage />, { route: '/connections?tab=blocked' })

    await userEvent.click(await screen.findByRole('button', { name: 'Unblock' }))
    await waitFor(() => expect(unblocked).toBe(1))
  })
})

describe('ConnectionsPage: ask for help', () => {
  it('validates, sends the broadcast and opens the new request', async () => {
    baseline()
    let body: unknown
    server.use(
      http.post(`${API}/student/connections/help/broadcast`, async ({ request }) => {
        body = await request.json()
        return HttpResponse.json({ status: 'success', data: { help_request_id: 55, notified_count: 3, expires_at: '2026-12-19T12:00:00' } })
      }),
    )
    const { router } = renderWithProviders(<ConnectionsPage />, { route: '/connections' })

    await userEvent.click(screen.getByRole('button', { name: 'Ask for help' }))
    const dialog = await screen.findByRole('dialog')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Send request' }))
    expect(await within(dialog).findByText('Say what you need help with')).toBeInTheDocument()
    expect(body).toBeUndefined()

    await userEvent.type(within(dialog).getByLabelText(/Subject/), 'Organic chemistry')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Send request' }))

    await waitFor(() => expect(router.state.location.pathname).toBe('/connections/help/55'))
    expect(body).toEqual({ subject: 'Organic chemistry' })
  })
})

describe('ConnectionsPage: find a helper', () => {
  it('lists matching helpers, and says so when there are none', async () => {
    baseline()
    server.use(
      http.post(`${API}/student/connections/help/find`, async ({ request }) => {
        const { subject } = (await request.json()) as { subject: string }
        return HttpResponse.json({
          status: 'success',
          data: subject === 'Calculus' ? { subject, total: 1, helpers: [{ user: person(7, { name: 'Ada Lovelace' }), expertise_score: 90, expertise_level: 3, reason: 'Strong in Calculus' }] } : { subject, total: 0, helpers: [] },
        })
      }),
    )
    renderWithProviders(<ConnectionsPage />, { route: '/connections' })

    await userEvent.click(screen.getByRole('button', { name: 'Find a helper' }))
    const dialog = await screen.findByRole('dialog')
    await userEvent.type(within(dialog).getByLabelText(/Subject/), 'Calculus')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Search' }))
    expect(await within(dialog).findByText('Strong in Calculus')).toBeInTheDocument()

    await userEvent.clear(within(dialog).getByLabelText(/Subject/))
    await userEvent.type(within(dialog).getByLabelText(/Subject/), 'Basketry')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Search' }))
    expect(await within(dialog).findByText('No matches yet')).toBeInTheDocument()
  })
})

describe('ConnectionsPage: online now', () => {
  it('lists connections who are online, with their online dot', async () => {
    baseline()
    server.use(http.get(`${API}/student/connections/online`, () => page([{ id: 1, user: person(7, { name: 'Ada Lovelace', is_online: true }) }])))
    renderWithProviders(<ConnectionsPage />, { route: '/connections?tab=online' })
    expect(await screen.findByRole('link', { name: 'Ada Lovelace' })).toBeInTheDocument()
    expect(screen.getByText('Online')).toBeInTheDocument()
  })

  it('refreshes the list when someone comes online', async () => {
    baseline()
    let online: unknown[] = []
    server.use(http.get(`${API}/student/connections/online`, () => page(online)))
    const fake = new EventEmitter() as EventEmitter & { active: boolean; connect: () => void; disconnect: () => void }
    Object.assign(fake, { active: true, connect: () => {}, disconnect: () => {} })
    const factory = () => fake as unknown as Socket
    renderWithProviders(
      <RealtimeProvider factory={factory}>
        <ConnectionsRealtime />
        <ConnectionsPage />
      </RealtimeProvider>,
      { route: '/connections?tab=online' },
    )
    expect(await screen.findByText('Nobody is online right now')).toBeInTheDocument()

    online = [{ id: 1, user: person(7, { name: 'Ada Lovelace', is_online: true }) }]
    act(() => void fake.emit('user_status_changed', { user_id: 7, is_online: true }))
    expect(await screen.findByRole('link', { name: 'Ada Lovelace' })).toBeInTheDocument()
  })

  it('shows an empty state when nobody is online', async () => {
    baseline()
    server.use(http.get(`${API}/student/connections/online`, empty))
    renderWithProviders(<ConnectionsPage />, { route: '/connections?tab=online' })
    expect(await screen.findByText('Nobody is online right now')).toBeInTheDocument()
  })
})

describe('ConnectionsPage: private notes', () => {
  async function openNotes() {
    await userEvent.click(await screen.findByRole('button', { name: 'More actions for Ada Lovelace' }))
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Private notes' }))
    return screen.findByRole('dialog')
  }

  it('loads the notes, saves a change and closes', async () => {
    baseline()
    let body: unknown
    server.use(
      http.get(`${API}/student/connections/list`, () => page([{ id: 3, user: person(7, { name: 'Ada Lovelace' }) }])),
      http.get(`${API}/student/connections/3/notes`, () => HttpResponse.json({ status: 'success', data: { connection_id: 3, notes: 'Met in calculus' } })),
      http.put(`${API}/student/connections/3/notes/update`, async ({ request }) => ((body = await request.json()), HttpResponse.json({ status: 'success', data: { connection_id: 3, notes: 'x' } }))),
    )
    renderWithProviders(<ConnectionsPage />, { route: '/connections' })

    const dialog = await openNotes()
    const box = await within(dialog).findByRole('textbox', { name: /Notes/ })
    expect(box).toHaveValue('Met in calculus')
    const save = within(dialog).getByRole('button', { name: 'Save notes' })
    expect(save).toBeDisabled()
    await userEvent.type(box, ' and physics')
    await userEvent.click(save)

    await waitFor(() => expect(body).toEqual({ notes: 'Met in calculus and physics' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
  })

  it('shows an error with retry when the notes cannot be loaded', async () => {
    baseline()
    server.use(
      http.get(`${API}/student/connections/list`, () => page([{ id: 3, user: person(7, { name: 'Ada Lovelace' }) }])),
      http.get(`${API}/student/connections/3/notes`, () => HttpResponse.json({ status: 'error', message: 'down' }, { status: 500 })),
    )
    renderWithProviders(<ConnectionsPage />, { route: '/connections' })
    const dialog = await openNotes()
    expect(await within(dialog).findByRole('button', { name: 'Try again' })).toBeInTheDocument()
  })
})

describe('ConnectionsPage: tools carried over from the old app', () => {
  it('shows who is free to study, searching by subject', async () => {
    baseline()
    const subjects: (string | null)[] = []
    server.use(
      http.get(`${API}/student/connections/available-now`, ({ request }) => {
        const subject = new URL(request.url).searchParams.get('subject')
        subjects.push(subject)
        const availability = { is_online: true, can_help_with_subject: !!subject, schedule_available: false, score: 50 }
        return HttpResponse.json({ status: 'success', data: { available_now: [{ user: person(7), availability }] } })
      }),
    )
    renderWithProviders(<ConnectionsPage />, { route: '/connections?tab=available' })
    expect(await screen.findByText('Online')).toBeInTheDocument()

    await userEvent.type(screen.getByRole('textbox', { name: 'Subject you need help with' }), 'Calculus')
    await userEvent.click(screen.getByRole('button', { name: 'Check' }))

    expect(await screen.findByText('Strong in Calculus · Online')).toBeInTheDocument()
    expect(subjects).toEqual([null, 'Calculus'])
  })

  it('lists mutual connections and the people you can help', async () => {
    baseline()
    server.use(
      http.get(`${API}/student/connections/suggestions`, () => HttpResponse.json({ status: 'success', data: { study_partners: [{ category: 'study_partner', user: person(7), mutuals_count: 1, match_score: 60, reasons: [] }], mentors: [] } })),
      http.get(`${API}/student/connections/mutual/7`, () => HttpResponse.json({ status: 'success', data: { count: 1, mutual_connections: [{ id: 3, user: person(8, { name: 'Shared Friend' }) }] } })),
      http.get(`${API}/student/threads/help/suggestions`, () => HttpResponse.json({ status: 'success', data: { suggestions: [{ user: person(9, { name: 'Needs Help' }), match_details: { can_help_with: ['Optics'], has_pending_request: false } }] } })),
    )
    renderWithProviders(<ConnectionsPage />, { route: '/connections?tab=suggestions' })

    await userEvent.click(await screen.findByRole('button', { name: '1 mutual connection' }))
    expect(await within(screen.getByRole('dialog')).findByRole('link', { name: 'Shared Friend' })).toBeInTheDocument()
    await userEvent.keyboard('{Escape}')

    expect(await screen.findByRole('heading', { name: 'People you can help' })).toBeInTheDocument()
    expect(screen.getByText('Optics')).toBeInTheDocument()
  })
})
