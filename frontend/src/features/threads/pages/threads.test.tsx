import { act, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse } from 'msw'
import { describe, expect, it } from 'vitest'
import { RealtimeProvider } from '@/core/realtime/realtime'
import { renderWithProviders } from '@/test/render'
import { API, server } from '@/test/server'
import { ThreadsRealtime } from '../components/threads-realtime'
import { FakeSocket } from '../test-socket'
import type { MyThread, ThreadSummary } from '../types'
import { ThreadsPage } from './threads'

const ok = (data: unknown) => HttpResponse.json({ status: 'success', data })
const mine = (id: number, over: Partial<MyThread> = {}): MyThread => ({
  id, title: `Thread ${id}`, avatar: null, department: 'Physics', tags: ['waves'], member_count: 3, max_members: 10, message_count: 5, is_open: true,
  is_creator: false, last_activity: '2026-12-19T09:00:00', last_message: { text: 'Hello all', sender: 'Ada', sender_id: 7, sent_at: '2026-12-19T09:00:00Z', status: 'sent' },
  unread_count: 0, your_role: 'member', ...over,
})
const summary = (id: number, over: Partial<ThreadSummary> = {}): ThreadSummary => ({
  id, title: `Open ${id}`, description: 'A place to study', department: 'Maths', tags: ['algebra'], avatar: null, member_count: 3, max_members: 10,
  requires_approval: false, has_pending_request: false, ...over,
})

/** Quiet defaults for every endpoint the page touches; tests override the one they care about. */
function baseline() {
  server.use(
    http.get(`${API}/student/threads/my-threads`, () => ok({ threads: [], total: 0 })),
    http.get(`${API}/student/threads/recommended`, () => ok({ recommendations: [] })),
    http.get(`${API}/student/threads/open`, () => ok({ threads: [], has_more: false, next_offset: null })),
    http.get(`${API}/student/threads/popular`, () => ok({ threads: [] })),
    http.get(`${API}/student/threads/invites`, () => ok({ invites: [], total: 0 })),
    http.get(`${API}/student/threads/my-requests`, () => ok({ my_requests: [], total: 0 })),
    http.get(`${API}/student/threads/pending-requests`, () => ok({ pending_requests: [], total: 0 })),
  )
}

describe('ThreadsPage: my threads', () => {
  it('lists your threads with unread badge and last message', async () => {
    baseline()
    server.use(http.get(`${API}/student/threads/my-threads`, () => ok({ threads: [mine(1, { unread_count: 4 }), mine(2, { is_creator: true })], total: 2 })))
    renderWithProviders(<ThreadsPage />, { route: '/threads' })

    const first = await screen.findByRole('link', { name: 'Thread 1' })
    expect(first).toHaveAttribute('href', '/threads/1')
    expect(screen.getByLabelText('4 unread')).toBeInTheDocument()
    expect(screen.getByText('Owner')).toBeInTheDocument()
    expect(screen.getAllByText('Hello all')).toHaveLength(2)
    expect(screen.getByRole('link', { name: 'New thread' })).toHaveAttribute('href', '/threads/new')
  })

  it('points to Discover when you are in no threads', async () => {
    baseline()
    renderWithProviders(<ThreadsPage />, { route: '/threads' })
    expect(await screen.findByText("You're not in any threads yet")).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Discover threads' }))
    expect(await screen.findByRole('heading', { name: 'Recommended for you' })).toBeInTheDocument()
  })

  it('shows an error with retry and recovers', async () => {
    baseline()
    let fail = true
    server.use(http.get(`${API}/student/threads/my-threads`, () => (fail ? HttpResponse.json({ status: 'error', message: 'down' }, { status: 500 }) : ok({ threads: [mine(1)], total: 1 }))))
    renderWithProviders(<ThreadsPage />, { route: '/threads' })
    const retry = await screen.findByRole('button', { name: 'Try again' })
    fail = false
    await userEvent.click(retry)
    expect(await screen.findByRole('link', { name: 'Thread 1' })).toBeInTheDocument()
  })

  it('updates a row live when a message arrives and moves it to the top', async () => {
    baseline()
    server.use(http.get(`${API}/student/threads/my-threads`, () => ok({ threads: [mine(1, { last_activity: '2026-12-19T09:00:00' }), mine(2, { last_activity: '2026-12-19T08:00:00' })], total: 2 })))
    const fake = new FakeSocket()
    const factory = () => fake.asSocket()
    renderWithProviders(
      <RealtimeProvider factory={factory}>
        <ThreadsRealtime />
        <ThreadsPage />
      </RealtimeProvider>,
      { route: '/threads' },
    )
    await screen.findByRole('link', { name: 'Thread 2' })

    act(() => void fake.trigger('thread_list_update', { thread_id: 2, last_activity: '2026-12-19T10:00:00', last_message: { text: 'New news', sender: 'Grace', sender_id: 9, sent_at: '2026-12-19T10:00:00Z', status: 'sent' } }))

    expect(await screen.findByText('New news')).toBeInTheDocument()
    expect(screen.getByLabelText('1 unread')).toBeInTheDocument()
    const titles = screen.getAllByRole('link', { name: /^Thread \d$/ }).map((l) => l.textContent)
    expect(titles).toEqual(['Thread 2', 'Thread 1'])
  })
})

describe('ThreadsPage: discover', () => {
  it('joins an open thread directly and goes to its room', async () => {
    baseline()
    let body: unknown = 'unset'
    server.use(
      http.get(`${API}/student/threads/open`, () => ok({ threads: [summary(5)], has_more: false, next_offset: null })),
      http.post(`${API}/student/threads/5/join`, async ({ request }) => ((body = await request.json().catch(() => undefined)), ok({ joined: true, thread_id: 5 }))),
    )
    const { router } = renderWithProviders(<ThreadsPage />, { route: '/threads?tab=discover' })

    await userEvent.click(await screen.findByRole('button', { name: 'Join' }))
    await waitFor(() => expect(router.state.location.pathname).toBe('/threads/5'))
    expect(body).toBeUndefined()
  })

  it('sends a request with a note when the thread needs approval', async () => {
    baseline()
    let body: unknown
    server.use(
      http.get(`${API}/student/threads/recommended`, () => ok({ recommendations: [summary(6, { requires_approval: true, reasons: ['Your department'] })] })),
      http.post(`${API}/student/threads/6/join`, async ({ request }) => ((body = await request.json()), ok({ joined: false, request_id: 9 }))),
    )
    const { router } = renderWithProviders(<ThreadsPage />, { route: '/threads?tab=discover' })

    expect(await screen.findByText('Your department')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Request to join' }))
    const dialog = await screen.findByRole('dialog')
    await userEvent.type(within(dialog).getByLabelText('Message'), 'I study this too')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Send request' }))

    await waitFor(() => expect(body).toEqual({ message: 'I study this too' }))
    expect(router.state.location.pathname).toBe('/threads')
  })

  it('shows Requested and Full instead of a join button', async () => {
    baseline()
    server.use(http.get(`${API}/student/threads/open`, () => ok({ threads: [summary(7, { has_pending_request: true }), summary(8, { member_count: 10 })], has_more: false, next_offset: null })))
    renderWithProviders(<ThreadsPage />, { route: '/threads?tab=discover' })
    expect(await screen.findByRole('button', { name: 'Requested' })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Full' })).toBeDisabled()
  })

  it('loads more open threads with the offset', async () => {
    baseline()
    const offsets: (string | null)[] = []
    server.use(
      http.get(`${API}/student/threads/open`, ({ request }) => {
        const offset = new URL(request.url).searchParams.get('offset')
        offsets.push(offset)
        return offset === '0' ? ok({ threads: [summary(1)], has_more: true, next_offset: 20 }) : ok({ threads: [summary(2)], has_more: false, next_offset: null })
      }),
    )
    renderWithProviders(<ThreadsPage />, { route: '/threads?tab=discover' })
    await userEvent.click(await screen.findByRole('button', { name: /load more/i }))
    expect(await screen.findByRole('link', { name: 'Open 2' })).toBeInTheDocument()
    expect(offsets).toEqual(['0', '20'])
  })
})

describe('ThreadsPage: invites and requests', () => {
  it('accepts an invite and opens the thread', async () => {
    baseline()
    let accepted = 0
    server.use(
      http.get(`${API}/student/threads/invites`, () => ok({ invites: [{ invite_id: 4, thread: { id: 11, title: 'Invited thread', description: null, member_count: 2, max_members: 8, tags: [], department: null, avatar: null }, invited_by: { id: 7, username: 'ada', name: 'Ada Lovelace', avatar: null }, message: 'Join us!', invited_at: '2026-12-19T08:00:00' }], total: 1 })),
      http.post(`${API}/student/threads/invites/4/accept`, () => (accepted++, ok({ thread_id: 11 }))),
    )
    const { router } = renderWithProviders(<ThreadsPage />, { route: '/threads?tab=invites' })

    expect(await screen.findByText('Join us!')).toBeInTheDocument()
    expect(screen.getByText('Ada Lovelace')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Accept' }))
    await waitFor(() => expect(router.state.location.pathname).toBe('/threads/11'))
    expect(accepted).toBe(1)
  })

  it('declines an invite', async () => {
    baseline()
    let declined = 0
    server.use(
      http.get(`${API}/student/threads/invites`, () => ok({ invites: [{ invite_id: 4, thread: { id: 11, title: 'Invited thread', description: null, member_count: 2, max_members: 8, tags: [], department: null, avatar: null }, invited_by: null, message: null, invited_at: null }], total: 1 })),
      http.post(`${API}/student/threads/invites/4/decline`, () => (declined++, ok({}))),
    )
    renderWithProviders(<ThreadsPage />, { route: '/threads?tab=invites' })
    await userEvent.click(await screen.findByRole('button', { name: 'Decline' }))
    await waitFor(() => expect(declined).toBe(1))
  })

  it('approves and declines requests to your threads, and cancels your own', async () => {
    baseline()
    const calls: string[] = []
    server.use(
      http.get(`${API}/student/threads/pending-requests`, () => ok({ pending_requests: [{ request_id: 21, thread: { id: 3, title: 'My group', member_count: 2, max_members: 6 }, requester: { id: 9, username: 'grace', name: 'Grace Hopper', avatar: null }, message: 'Please', requested_at: '2026-12-19T07:00:00' }], total: 1 })),
      http.get(`${API}/student/threads/my-requests`, () => ok({ my_requests: [{ request_id: 31, thread: { id: 4, title: 'Their group', member_count: 5, max_members: 6, is_full: false }, requested_at: '2026-12-19T06:00:00' }], total: 1 })),
      http.post(`${API}/student/threads/3/requests/21/approve`, () => (calls.push('approve'), ok({}))),
      http.post(`${API}/student/threads/3/requests/21/reject`, () => (calls.push('reject'), ok({}))),
      http.delete(`${API}/student/threads/requests/31/cancel`, () => (calls.push('cancel'), ok({}))),
    )
    renderWithProviders(<ThreadsPage />, { route: '/threads?tab=requests' })

    expect(await screen.findByText('"Please"')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Approve' }))
    await waitFor(() => expect(calls).toEqual(['approve']))
    await userEvent.click(screen.getByRole('button', { name: 'Decline' }))
    await waitFor(() => expect(calls).toEqual(['approve', 'reject']))
    await userEvent.click(screen.getByRole('button', { name: 'Cancel request' }))
    await waitFor(() => expect(calls).toEqual(['approve', 'reject', 'cancel']))
  })

  it('shows counts on the Invites and Requests tabs', async () => {
    baseline()
    server.use(
      http.get(`${API}/student/threads/invites`, () => ok({ invites: [{ invite_id: 1, thread: { id: 1, title: 'x', description: null, member_count: 1, max_members: 5, tags: [], department: null, avatar: null }, invited_by: null, message: null, invited_at: null }], total: 1 })),
    )
    renderWithProviders(<ThreadsPage />, { route: '/threads' })
    expect(await screen.findByLabelText('1 pending')).toBeInTheDocument()
  })
})
