import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse } from 'msw'
import { describe, expect, it } from 'vitest'
import { makeUser, renderWithProviders } from '@/test/render'
import { API, server } from '@/test/server'
import type { ConnectionUser } from '../types'
import { ConnectButton } from './connect-button'

const person = (id: number): ConnectionUser => ({ id, username: `user${id}`, name: `User ${id}`, avatar: null })
const list = <T,>(data: T[]) => HttpResponse.json({ status: 'success', data, total: data.length, has_more: false, next_cursor: null })

interface World {
  accepted: { id: number; user: ConnectionUser }[]
  received: { request_id: number; user: ConnectionUser }[]
  sent: { request_id: number; user: ConnectionUser }[]
  blocked: ConnectionUser[]
}

/** Serves the four lists the button reads from `world`, which handlers may mutate. */
function serve(world: Partial<World> = {}) {
  const w: World = { accepted: [], received: [], sent: [], blocked: [], ...world }
  server.use(
    http.get(`${API}/student/connections/list`, () => list(w.accepted)),
    http.get(`${API}/student/connections/requests/received`, () => list(w.received)),
    http.get(`${API}/student/connections/requests/sent`, () => list(w.sent)),
    http.get(`${API}/student/connections/blocked/list`, () => HttpResponse.json({ status: 'success', data: { blocked_users: w.blocked, total: w.blocked.length } })),
  )
  return w
}

describe('ConnectButton', () => {
  it('sends a request and then shows Requested', async () => {
    const world = serve()
    let posted = 0
    server.use(
      http.post(`${API}/student/connections/request/7`, () => {
        posted += 1
        world.sent.push({ request_id: 1, user: person(7) })
        return HttpResponse.json({ status: 'success', data: { connection_id: 1, is_instant: false, connection_status: 'pending' } })
      }),
    )
    renderWithProviders(<ConnectButton userId={7} />)

    const button = await screen.findByRole('button', { name: 'Connect' })
    await waitFor(() => expect(button).toBeEnabled())
    await userEvent.click(button)

    expect(await screen.findByRole('button', { name: 'Requested' })).toBeDisabled()
    expect(posted).toBe(1)
  })

  it('shows Connect again and stays usable when the request fails', async () => {
    serve()
    server.use(http.post(`${API}/student/connections/request/7`, () => HttpResponse.json({ status: 'error', message: 'Nope' }, { status: 500 })))
    renderWithProviders(<ConnectButton userId={7} />)

    const button = await screen.findByRole('button', { name: 'Connect' })
    await waitFor(() => expect(button).toBeEnabled())
    await userEvent.click(button)

    await waitFor(() => expect(screen.getByRole('button', { name: 'Connect' })).toBeEnabled())
    expect(screen.queryByRole('button', { name: 'Requested' })).not.toBeInTheDocument()
  })

  it('reflects an existing connection and a block', async () => {
    serve({ accepted: [{ id: 1, user: person(7) }], blocked: [person(8)] })
    renderWithProviders(
      <>
        <ConnectButton userId={7} />
        <ConnectButton userId={8} />
      </>,
    )
    expect(await screen.findByRole('button', { name: 'Connected' })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Blocked' })).toBeDisabled()
  })

  it('shows Requested for a request already sent', async () => {
    serve({ sent: [{ request_id: 3, user: person(7) }] })
    renderWithProviders(<ConnectButton userId={7} />)
    expect(await screen.findByRole('button', { name: 'Requested' })).toBeDisabled()
  })

  it('lets you accept a request they sent you, then shows Connected', async () => {
    const world = serve({ received: [{ request_id: 12, user: person(7) }] })
    let accepted = 0
    server.use(
      http.post(`${API}/student/connections/accept/12`, () => {
        accepted += 1
        world.received = []
        world.accepted.push({ id: 12, user: person(7) })
        return HttpResponse.json({ status: 'success' })
      }),
    )
    renderWithProviders(<ConnectButton userId={7} />)

    await userEvent.click(await screen.findByRole('button', { name: 'Accept request' }))

    expect(await screen.findByRole('button', { name: 'Connected' })).toBeDisabled()
    expect(accepted).toBe(1)
  })

  it('renders nothing, and requests nothing, for your own id', () => {
    // No handlers are registered: an unexpected request would fail the test.
    const { container } = renderWithProviders(<ConnectButton userId={1} />, { user: makeUser({ id: 1 }) })
    expect(container).toBeEmptyDOMElement()
  })
})
