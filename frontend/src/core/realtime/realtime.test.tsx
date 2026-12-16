import { act, render, renderHook, screen } from '@testing-library/react'
import { EventEmitter } from 'node:events'
import type { ReactNode } from 'react'
import type { Socket } from 'socket.io-client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useSessionStore } from '@/core/auth/session-store'
import type { CurrentUser } from '@/core/auth/types'
import { RealtimeProvider, useRealtimeStatus, useSocketEvent } from './realtime'

class FakeSocket extends EventEmitter {
  active = true
  connect = vi.fn(() => this)
  disconnect = vi.fn(() => this)
  // socket.io's `on/off` names
  on(event: string, fn: (...a: never[]) => void) { return super.on(event, fn as never) }
  off(event: string, fn: (...a: never[]) => void) { return super.off(event, fn as never) }
  removeAllListeners(event?: string) { return super.removeAllListeners(event) }
}

const user = { id: 1, name: 'A', username: 'a', email: 'a@x', email_verified: true, role: 'student', status: 'approved' } as CurrentUser

function setup() {
  const fake = new FakeSocket()
  const factory = vi.fn(() => fake as unknown as Socket)
  const wrapper = ({ children }: { children: ReactNode }) => <RealtimeProvider factory={factory}>{children}</RealtimeProvider>
  return { fake, factory, wrapper }
}

beforeEach(() => vi.useFakeTimers())
afterEach(() => vi.useRealTimers())

describe('RealtimeProvider', () => {
  it('does not open a socket for visitors', () => {
    useSessionStore.getState().setUnauthenticated()
    const { factory, wrapper } = setup()
    renderHook(() => useRealtimeStatus(), { wrapper })
    expect(factory).not.toHaveBeenCalled()
  })

  it('connects when signed in, reports status, and disconnects on sign-out', () => {
    useSessionStore.getState().setAuthenticated(user)
    const { fake, wrapper } = setup()
    const { result } = renderHook(() => useRealtimeStatus(), { wrapper })
    expect(fake.connect).toHaveBeenCalledTimes(1)
    expect(result.current).toBe('connecting')
    act(() => { fake.emit('connect') })
    expect(result.current).toBe('connected')
    act(() => { useSessionStore.getState().setUnauthenticated() })
    expect(fake.disconnect).toHaveBeenCalled()
    expect(result.current).toBe('idle')
  })

  it('retries after the server refuses the handshake (e.g. expired token), with backoff', () => {
    useSessionStore.getState().setAuthenticated(user)
    const { fake, wrapper } = setup()
    renderHook(() => useRealtimeStatus(), { wrapper })
    fake.active = false // socket.io gave up: it will not retry on its own
    act(() => { fake.emit('connect_error', new Error('refused')) })
    expect(fake.connect).toHaveBeenCalledTimes(1)
    act(() => { vi.advanceTimersByTime(3_000) })
    expect(fake.connect).toHaveBeenCalledTimes(2)
  })

  it('delivers events to subscribers and unsubscribes on unmount', () => {
    useSessionStore.getState().setAuthenticated(user)
    const { fake, wrapper } = setup()
    const handler = vi.fn()
    function Listener() {
      useSocketEvent<{ n: number }>('ping', handler)
      return <p>listening</p>
    }
    const { unmount } = render(<Listener />, { wrapper })
    expect(screen.getByText('listening')).toBeInTheDocument()
    act(() => { fake.emit('ping', { n: 1 }) })
    expect(handler).toHaveBeenCalledWith({ n: 1 })
    unmount()
    act(() => { fake.emit('ping', { n: 2 }) })
    expect(handler).toHaveBeenCalledTimes(1)
  })
})
