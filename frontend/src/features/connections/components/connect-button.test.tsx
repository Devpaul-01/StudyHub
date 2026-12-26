import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse } from 'msw'
import { describe, expect, it } from 'vitest'
import { makeUser, renderWithProviders } from '@/test/render'
import { API, server } from '@/test/server'
import type { UserRelationship } from '../types'
import { ConnectButton } from './connect-button'

type World = Record<number, UserRelationship>

/** Answers the batch status lookup from `world` (absent ids are strangers) and records each request. */
function serve(world: World = {}) {
  const asked: number[][] = []
  server.use(
    http.post(`${API}/student/connections/status`, async ({ request }) => {
      const { user_ids } = (await request.json()) as { user_ids: number[] }
      asked.push(user_ids)
      const statuses = Object.fromEntries(user_ids.map((id) => [id, world[id] ?? { state: 'none' }]))
      return HttpResponse.json({ status: 'success', data: { statuses } })
    }),
  )
  return { world, asked }
}

describe('ConnectButton', () => {
  it('sends a request and then shows Requested', async () => {
    const { world } = serve()
    let posted = 0
    server.use(
      http.post(`${API}/student/connections/request/7`, () => {
        posted += 1
        world[7] = { state: 'pending_sent', request_id: 1 }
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
    serve({ 7: { state: 'connected' }, 8: { state: 'blocked' } })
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
    serve({ 7: { state: 'pending_sent', request_id: 3 } })
    renderWithProviders(<ConnectButton userId={7} />)
    expect(await screen.findByRole('button', { name: 'Requested' })).toBeDisabled()
  })

  it('lets you accept a request they sent you, then shows Connected', async () => {
    const { world } = serve({ 7: { state: 'pending_received', request_id: 12 } })
    let accepted = 0
    server.use(
      http.post(`${API}/student/connections/accept/12`, () => {
        accepted += 1
        world[7] = { state: 'connected' }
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

  it('asks about every button on screen in one request', async () => {
    const { asked } = serve({ 8: { state: 'connected' } })
    renderWithProviders(
      <>
        <ConnectButton userId={7} />
        <ConnectButton userId={8} />
        <ConnectButton userId={9} />
        <ConnectButton userId={7} />
      </>,
    )
    expect(await screen.findByRole('button', { name: 'Connected' })).toBeInTheDocument()
    expect(asked).toEqual([[7, 8, 9]])
  })

  it('splits a very long list into requests the server accepts', async () => {
    const { asked } = serve()
    renderWithProviders(<>{Array.from({ length: 150 }, (_, i) => <ConnectButton key={i} userId={i + 10} />)}</>)
    await waitFor(() => expect(asked.map((ids) => ids.length).sort((a, b) => a - b)).toEqual([50, 100]))
  })

  it('still offers Connect when the lookup fails, since the server decides', async () => {
    server.use(http.post(`${API}/student/connections/status`, () => HttpResponse.json({ status: 'error', message: 'down' }, { status: 500 })))
    renderWithProviders(<ConnectButton userId={7} />)
    const button = await screen.findByRole('button', { name: 'Connect' })
    await waitFor(() => expect(button).toBeEnabled())
  })
})
