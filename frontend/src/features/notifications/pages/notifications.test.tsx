import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse } from 'msw'
import { beforeEach, describe, expect, it } from 'vitest'
import { renderWithProviders } from '@/test/render'
import { API, server } from '@/test/server'
import type { NotificationItem } from '../types'
import { NotificationSettingsPage } from './notification-settings'
import { NotificationsPage } from './notifications'

const note = (id: number, over: Partial<NotificationItem> = {}): NotificationItem => ({
  id, title: `Title ${id}`, body: `Body ${id}`, type: 'like', related_type: 'post', related_id: id,
  link: `/student/posts/view/${id}`, is_read: false, created_at: '2026-12-19T09:00:00', read_at: null, ...over,
})

interface World {
  items: NotificationItem[]
  unread: number
  hasMore?: boolean
  requests: URLSearchParams[]
}

function serve(w: Partial<World> = {}) {
  const world: World = { items: [note(1), note(2, { is_read: true })], unread: 1, requests: [], ...w }
  server.use(
    http.get(`${API}/student/profile/notifications/all`, ({ request }) => {
      const q = new URL(request.url).searchParams
      world.requests.push(q)
      const before = q.get('before_id')
      const items = before ? [note(30, { title: 'Older one' })] : world.items
      return HttpResponse.json({
        status: 'success',
        data: {
          notifications: items, enable_notification: true, enable_notification_sound: false, unread_count: world.unread,
          count: items.length, has_more: !before && !!world.hasMore, next_cursor: !before && world.hasMore ? 2 : null,
        },
      })
    }),
    http.get(`${API}/student/profile/notifications/unread-count`, () => HttpResponse.json({ status: 'success', data: { unread_count: world.unread } })),
  )
  return world
}

describe('NotificationsPage', () => {
  it('lists notifications and highlights the unread ones', async () => {
    serve()
    renderWithProviders(<NotificationsPage />, { route: '/notifications' })
    const list = await screen.findByRole('list', { name: 'Notifications' })
    expect(within(list).getAllByRole('listitem')).toHaveLength(2)
    expect(screen.getByRole('button', { name: /^Unread\. Title 1/ })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /^Title 2/ })).toBeInTheDocument()
    expect(await screen.findByText('1 unread')).toBeInTheDocument()
  })

  it('marks a notification read, lowers the count and opens its link', async () => {
    const world = serve()
    let marked = 0
    server.use(http.post(`${API}/student/profile/notifications/1/mark-read`, () => (marked++, HttpResponse.json({ status: 'success' }))))
    const { router } = renderWithProviders(<NotificationsPage />, { route: '/notifications' })
    await screen.findByText('1 unread')

    world.unread = 0
    await userEvent.click(screen.getByRole('button', { name: /^Unread\. Title 1/ }))

    await waitFor(() => expect(router.state.location.pathname).toBe('/student/posts/view/1'))
    expect(marked).toBe(1)
    expect(await screen.findByText('You are all caught up.')).toBeInTheDocument()
  })

  it('never follows a link that leaves the app', async () => {
    serve({ items: [note(1, { link: '//evil.example/steal' })] })
    server.use(http.post(`${API}/student/profile/notifications/1/mark-read`, () => HttpResponse.json({ status: 'success' })))
    const { router } = renderWithProviders(<NotificationsPage />, { route: '/notifications' })
    await userEvent.click(await screen.findByRole('button', { name: /^Unread\. Title 1/ }))
    await waitFor(() => expect(screen.getByRole('button', { name: /^Title 1/ })).toBeInTheDocument())
    expect(router.state.location.pathname).toBe('/notifications')
  })

  it('filters by type and by unread, keeping the choice in the URL', async () => {
    const world = serve()
    const { router } = renderWithProviders(<NotificationsPage />, { route: '/notifications' })
    await screen.findByRole('list', { name: 'Notifications' })

    await userEvent.click(screen.getByRole('button', { name: 'Connections' }))
    await waitFor(() => expect(world.requests.at(-1)?.get('type')).toBe('connections'))
    expect(router.state.location.search).toBe('?type=connections')

    await userEvent.click(screen.getByRole('checkbox', { name: 'Unread only' }))
    await waitFor(() => expect(world.requests.at(-1)?.get('unread_only')).toBe('true'))
    expect(router.state.location.search).toBe('?type=connections&unread=1')
  })

  it('shows an empty state and an error with retry', async () => {
    serve({ items: [] })
    renderWithProviders(<NotificationsPage />, { route: '/notifications' })
    expect(await screen.findByText('No notifications')).toBeInTheDocument()
  })

  it('recovers from a failed load', async () => {
    let fail = true
    server.use(
      http.get(`${API}/student/profile/notifications/all`, () => (fail ? HttpResponse.json({ status: 'error', message: 'down' }, { status: 500 }) : HttpResponse.json({ status: 'success', data: { notifications: [note(1)], enable_notification: true, enable_notification_sound: true, unread_count: 1, count: 1, has_more: false, next_cursor: null } }))),
      http.get(`${API}/student/profile/notifications/unread-count`, () => HttpResponse.json({ status: 'success', data: { unread_count: 1 } })),
    )
    renderWithProviders(<NotificationsPage />, { route: '/notifications' })
    const retry = await screen.findByRole('button', { name: 'Try again' })
    fail = false
    await userEvent.click(retry)
    expect(await screen.findByRole('button', { name: /^Unread\. Title 1/ })).toBeInTheDocument()
  })

  it('loads more with the cursor', async () => {
    serve({ hasMore: true })
    renderWithProviders(<NotificationsPage />, { route: '/notifications' })
    await userEvent.click(await screen.findByRole('button', { name: /load more/i }))
    expect(await screen.findByRole('button', { name: /^Unread\. Older one/ })).toBeInTheDocument()
  })

  it('deletes one notification', async () => {
    serve()
    let deleted = 0
    server.use(http.delete(`${API}/student/profile/notifications/2`, () => (deleted++, HttpResponse.json({ status: 'success' }))))
    renderWithProviders(<NotificationsPage />, { route: '/notifications' })
    await userEvent.click(await screen.findByRole('button', { name: 'Delete notification: Title 2' }))
    await waitFor(() => expect(screen.queryByRole('button', { name: /^Title 2/ })).not.toBeInTheDocument())
    expect(deleted).toBe(1)
  })

  it('marks everything in the current filter read', async () => {
    serve()
    let body: unknown
    server.use(http.post(`${API}/student/profile/notifications/mark-all-read`, async ({ request }) => ((body = await request.json().catch(() => null)), HttpResponse.json({ status: 'success', data: { marked_count: 1 } }))))
    renderWithProviders(<NotificationsPage />, { route: '/notifications?type=connections' })
    await screen.findByText('1 unread')
    await userEvent.click(screen.getByRole('button', { name: 'Mark all read' }))
    await waitFor(() => expect(body).toEqual({ type: 'connections' }))
  })

  it('clears all only after confirmation', async () => {
    serve()
    let cleared = 0
    server.use(http.delete(`${API}/student/profile/notifications/delete-all`, () => (cleared++, HttpResponse.json({ status: 'success', data: { deleted_count: 2 } }))))
    renderWithProviders(<NotificationsPage />, { route: '/notifications' })
    await userEvent.click(await screen.findByRole('button', { name: 'Clear all' }))
    const dialog = await screen.findByRole('alertdialog')
    expect(cleared).toBe(0)
    await userEvent.click(within(dialog).getByRole('button', { name: 'Clear all' }))
    await waitFor(() => expect(cleared).toBe(1))
  })
})

describe('NotificationSettingsPage', () => {
  beforeEach(() => {
    server.use(http.get(`${API}/student/profile/notifications/settings`, () => HttpResponse.json({ status: 'success', data: { enable_notification: true, enable_notification_sound: false } })))
  })

  it('shows the current settings and saves a change', async () => {
    serve()
    let body: unknown
    server.use(http.post(`${API}/student/profile/notifications/settings`, async ({ request }) => ((body = await request.json()), HttpResponse.json({ status: 'success', data: {} }))))
    renderWithProviders(<NotificationSettingsPage />, { route: '/notifications/settings' })

    const notifications = await screen.findByRole('switch', { name: 'Notifications' })
    const sound = screen.getByRole('switch', { name: 'Sound' })
    expect(notifications).toBeChecked()
    expect(sound).not.toBeChecked()

    await userEvent.click(sound)
    expect(sound).toBeChecked()
    await waitFor(() => expect(body).toEqual({ setting: 'enable_notification_sound', value: true }))
  })

  it('puts the switch back when the server refuses the change', async () => {
    serve()
    server.use(http.post(`${API}/student/profile/notifications/settings`, () => HttpResponse.json({ status: 'error', message: 'Nope' }, { status: 500 })))
    renderWithProviders(<NotificationSettingsPage />, { route: '/notifications/settings' })

    const notifications = await screen.findByRole('switch', { name: 'Notifications' })
    await userEvent.click(notifications)
    await waitFor(() => expect(screen.getByRole('switch', { name: 'Notifications' })).toBeChecked())
  })
})
