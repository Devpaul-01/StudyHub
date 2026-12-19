import { EventEmitter } from 'node:events'
import type { Socket } from 'socket.io-client'
import { vi } from 'vitest'

/**
 * A stand-in for the socket.io client in tests (each feature keeps its own copy: features do not import each other's internals). What the app `emit`s is recorded in `sent`;
 * `trigger` simulates an event arriving from the server. Test-only: nothing in the app imports it.
 */
export class FakeSocket extends EventEmitter {
  active = true
  sent: Array<{ event: string; payload: unknown }> = []
  connect = vi.fn(() => this)
  disconnect = vi.fn(() => this)

  override emit(event: string, payload?: unknown) {
    this.sent.push({ event, payload })
    return true
  }

  trigger(event: string, payload?: unknown) {
    return super.emit(event, payload)
  }

  sentOf(event: string) {
    return this.sent.filter((s) => s.event === event).map((s) => s.payload as Record<string, unknown>)
  }

  asSocket() {
    return this as unknown as Socket
  }
}
