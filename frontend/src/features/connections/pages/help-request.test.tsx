import { act, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { EventEmitter } from 'node:events'
import { http, HttpResponse } from 'msw'
import type { Socket } from 'socket.io-client'
import { describe, expect, it, vi } from 'vitest'
import { RealtimeProvider } from '@/core/realtime/realtime'
import { renderWithProviders } from '@/test/render'
import { API, server } from '@/test/server'
import { ConnectionsRealtime } from '../components/connections-realtime'
import type { HelpRequest } from '../types'
import { HelpRequestPage } from './help-request'

const PATH = '/connections/help/:requestId'
const help = (over: Partial<HelpRequest> = {}): HelpRequest => ({
  id: 9,
  subject: 'Organic chemistry',
  message: 'Stuck on SN2 mechanisms',
  status: 'active',
  expires_at: '2099-01-01T00:00:00',
  is_requester: false,
  requester: { id: 7, name: 'Ada Lovelace', username: 'ada', avatar: null },
  total_volunteers: 0,
  has_volunteered: false,
  ...over,
})
const serveHelp = (h: HelpRequest) => server.use(http.get(`${API}/student/connections/help/9`, () => HttpResponse.json({ status: 'success', data: h })))

class FakeSocket extends EventEmitter {
  active = true
  connect = vi.fn(() => this)
  disconnect = vi.fn(() => this)
  removeAllListeners(event?: string) { return super.removeAllListeners(event) }
}

describe('HelpRequestPage', () => {
  it('lets someone else volunteer, then shows that they did', async () => {
    let current = help()
    let posted = 0
    server.use(
      http.get(`${API}/student/connections/help/9`, () => HttpResponse.json({ status: 'success', data: current })),
      http.post(`${API}/student/connections/help/9/volunteer`, () => {
        posted += 1
        current = help({ has_volunteered: true })
        return HttpResponse.json({ status: 'success' })
      }),
    )
    renderWithProviders(<HelpRequestPage />, { route: '/connections/help/9', path: PATH })

    expect(await screen.findByRole('heading', { name: 'Organic chemistry' })).toBeInTheDocument()
    expect(screen.getByText('Stuck on SN2 mechanisms')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Message' })).toHaveAttribute('href', '/messages/7')

    await userEvent.click(screen.getByRole('button', { name: 'I can help' }))
    expect(await screen.findByText('You offered to help')).toBeInTheDocument()
    expect(posted).toBe(1)
  })

  it('disables volunteering once the request has expired', async () => {
    serveHelp(help({ status: 'expired' }))
    renderWithProviders(<HelpRequestPage />, { route: '/connections/help/9', path: PATH })

    expect(await screen.findByRole('button', { name: 'I can help' })).toBeDisabled()
    expect(screen.getByText('This request is no longer open.')).toBeInTheDocument()
    expect(screen.getByText('Expired')).toBeInTheDocument()
  })

  it('shows the requester their volunteers and adds new ones live', async () => {
    serveHelp(help({ is_requester: true }))
    const volunteers = [{ user_id: 21, name: 'Grace Hopper', username: 'grace', avatar: null, volunteered_at: '2026-12-19T09:00:00' }]
    server.use(
      http.get(`${API}/student/connections/help/9/volunteers`, () =>
        HttpResponse.json({ status: 'success', data: { help_request_id: 9, subject: 'x', status: 'active', volunteers, total_volunteers: volunteers.length, expires_at: null } }),
      ),
    )
    const fake = new FakeSocket()
    const factory = () => fake as unknown as Socket
    renderWithProviders(
      <RealtimeProvider factory={factory}>
        <ConnectionsRealtime />
        <HelpRequestPage />
      </RealtimeProvider>,
      { route: '/connections/help/9', path: PATH },
    )

    expect(await screen.findByRole('link', { name: 'Grace Hopper' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'I can help' })).not.toBeInTheDocument()

    volunteers.push({ user_id: 22, name: 'Alan Turing', username: 'alan', avatar: null, volunteered_at: '2026-12-19T09:05:00' })
    act(() => {
      fake.emit('help_volunteer_joined', { help_request_id: 9, volunteer: { user_id: 22, name: 'Alan Turing', username: 'alan', avatar: null }, total_volunteers: 2 })
    })
    expect(await screen.findByRole('link', { name: 'Alan Turing' })).toBeInTheDocument()
    expect(screen.getByText('People who can help (2)')).toBeInTheDocument()
  })

  it('shows an empty state while nobody has volunteered', async () => {
    serveHelp(help({ is_requester: true }))
    server.use(
      http.get(`${API}/student/connections/help/9/volunteers`, () =>
        HttpResponse.json({ status: 'success', data: { help_request_id: 9, subject: 'x', status: 'active', volunteers: [], total_volunteers: 0, expires_at: null } }),
      ),
    )
    renderWithProviders(<HelpRequestPage />, { route: '/connections/help/9', path: PATH })
    expect(await screen.findByText('No one yet')).toBeInTheDocument()
  })

  it('shows an error state when the request does not exist', async () => {
    server.use(http.get(`${API}/student/connections/help/9`, () => HttpResponse.json({ status: 'error', message: 'Help request not found' }, { status: 404 })))
    renderWithProviders(<HelpRequestPage />, { route: '/connections/help/9', path: PATH })
    await waitFor(() => expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument())
  })

  it('rejects a link with a non-numeric id without calling the server', () => {
    renderWithProviders(<HelpRequestPage />, { route: '/connections/help/abc', path: PATH })
    expect(screen.getByText('Help request not found')).toBeInTheDocument()
  })
})
