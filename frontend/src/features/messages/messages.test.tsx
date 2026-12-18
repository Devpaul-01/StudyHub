import { act, screen } from '@testing-library/react'
import { EventEmitter } from 'node:events'
import { http, HttpResponse } from 'msw'
import type { Socket } from 'socket.io-client'
import { describe, expect, it, vi } from 'vitest'
import { RealtimeProvider } from '@/core/realtime/realtime'
import { makeUser, renderWithProviders } from '@/test/render'
import { API, server } from '@/test/server'
import feature from './feature'
import { MessageButton } from './components/message-button'
import { useUnreadMessageCount } from './hooks/use-unread-message-count'
import { useMessagesRealtime } from './realtime'

class FakeSocket extends EventEmitter {
  active = true
  connect = vi.fn(() => this)
  disconnect = vi.fn(() => this)
  removeAllListeners(event?: string) { return super.removeAllListeners(event) }
}

function Probe() {
  useMessagesRealtime()
  return <output aria-label="unread">{useUnreadMessageCount() ?? 'none'}</output>
}

function setup(initial: number) {
  const state = { unread: initial, requests: 0 }
  server.use(
    http.get(`${API}/student/messages/unread-count`, () => {
      state.requests += 1
      return HttpResponse.json({ status: 'success', data: { unread_count: state.unread } })
    }),
  )
  const fake = new FakeSocket()
  const factory = () => fake as unknown as Socket
  renderWithProviders(
    <RealtimeProvider factory={factory}>
      <Probe />
    </RealtimeProvider>,
  )
  return { fake, state }
}

describe('messages feature', () => {
  it('registers its nav item inside the 200 band with an unread badge', () => {
    const [item] = feature.nav!
    expect(item!.id).toMatch(/^messages\./)
    expect(item!.order).toBeGreaterThanOrEqual(200)
    expect(item!.order).toBeLessThan(300)
    expect(item!.useBadge).toBe(useUnreadMessageCount)
  })
})

describe('MessageButton', () => {
  it('links to the conversation with that user', () => {
    renderWithProviders(<MessageButton userId={7} />)
    expect(screen.getByRole('link', { name: 'Message' })).toHaveAttribute('href', '/messages/7')
  })

  it('renders nothing for your own id', () => {
    const { container } = renderWithProviders(<MessageButton userId={1} />, { user: makeUser({ id: 1 }) })
    expect(container).toBeEmptyDOMElement()
  })
})

describe('direct message unread count', () => {
  it('loads the count, refetches on a new message and takes the server count from unread_count', async () => {
    const { fake, state } = setup(2)
    expect(await screen.findByText('2')).toBeInTheDocument()

    state.unread = 3
    act(() => { fake.emit('new_message', { id: 1 }) })
    expect(await screen.findByText('3')).toBeInTheDocument()

    const before = state.requests
    act(() => { fake.emit('unread_count', { count: 0 }) })
    expect(await screen.findByText('0')).toBeInTheDocument()
    expect(state.requests).toBe(before) // used the pushed number, no extra request
  })
})
