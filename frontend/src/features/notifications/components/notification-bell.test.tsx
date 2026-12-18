import { act, screen, waitFor } from '@testing-library/react'
import { EventEmitter } from 'node:events'
import { http, HttpResponse } from 'msw'
import type { Socket } from 'socket.io-client'
import { describe, expect, it, vi } from 'vitest'
import { RealtimeProvider } from '@/core/realtime/realtime'
import { renderWithProviders } from '@/test/render'
import { API, server } from '@/test/server'
import { NotificationBell } from './notification-bell'

class FakeSocket extends EventEmitter {
  active = true
  connect = vi.fn(() => this)
  disconnect = vi.fn(() => this)
  removeAllListeners(event?: string) { return super.removeAllListeners(event) }
}

function setup(initial: number | 'error') {
  const state = { unread: initial === 'error' ? 0 : initial, requests: 0 }
  server.use(
    http.get(`${API}/student/profile/notifications/unread-count`, () => {
      state.requests += 1
      if (initial === 'error') return HttpResponse.json({ status: 'error', message: 'boom' }, { status: 500 })
      return HttpResponse.json({ status: 'success', data: { unread_count: state.unread, enable_notification_sound: true } })
    }),
  )
  const fake = new FakeSocket()
  const factory = () => fake as unknown as Socket
  renderWithProviders(
    <RealtimeProvider factory={factory}>
      <NotificationBell />
    </RealtimeProvider>,
  )
  return { fake, state }
}

describe('NotificationBell', () => {
  it('links to the notifications page and shows the unread count', async () => {
    setup(3)
    const link = await screen.findByRole('link', { name: 'Notifications, 3 unread' })
    expect(link).toHaveAttribute('href', '/notifications')
  })

  it('shows no count when everything is read', async () => {
    const { state } = setup(0)
    await waitFor(() => expect(state.requests).toBe(1))
    expect(await screen.findByRole('link', { name: 'Notifications' })).toBeInTheDocument()
  })

  it('still renders the bell when the count cannot load', async () => {
    const { state } = setup('error')
    await waitFor(() => expect(state.requests).toBeGreaterThan(0))
    expect(screen.getByRole('link', { name: 'Notifications' })).toBeInTheDocument()
  })

  it('updates the count when the server pushes a notification', async () => {
    const { fake, state } = setup(3)
    await screen.findByRole('link', { name: 'Notifications, 3 unread' })

    state.unread = 4
    act(() => { fake.emit('new_notification', { id: 9, title: 'Hi', body: 'x', type: 'post_like', link: null, related_type: null, related_id: null, created_at: null }) })

    expect(await screen.findByRole('link', { name: 'Notifications, 4 unread' })).toBeInTheDocument()
  })

  it('resyncs after a reconnect but not on the first connect', async () => {
    const { fake, state } = setup(3)
    await screen.findByRole('link', { name: 'Notifications, 3 unread' })

    act(() => { fake.emit('connect') })
    expect(state.requests).toBe(1)

    state.unread = 5
    act(() => { fake.emit('disconnect', 'transport close') })
    act(() => { fake.emit('connect') })

    expect(await screen.findByRole('link', { name: 'Notifications, 5 unread' })).toBeInTheDocument()
    expect(state.requests).toBe(2)
  })
})
