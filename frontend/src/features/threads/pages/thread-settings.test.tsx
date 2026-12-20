import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse } from 'msw'
import { describe, expect, it } from 'vitest'
import { renderWithProviders } from '@/test/render'
import { API, server } from '@/test/server'
import { ThreadSettingsPage } from './thread-settings'

const ok = (data: unknown = {}) => HttpResponse.json({ status: 'success', data })
const person = { id: 1, name: 'Me', username: 'me', avatar: null }
const detail = (isCreator = true) => ({
  thread: { id: 9, title: 'Calculus group', description: 'Exam prep', department: null, tags: ['calculus'], avatar: null, is_open: true, member_count: 3, max_members: 10, is_full: false, requires_approval: true, created_at: '2026-12-01T10:00:00', last_activity: '2026-12-19T10:00:00', creator_id: 1, creator: person, post: null, is_standalone: true },
  user_status: { is_member: true, is_creator: isCreator, your_role: isCreator ? 'creator' : 'member', has_pending_request: false, can_join: false, requires_approval: true },
})
const route = { route: '/threads/9/settings', path: '/threads/:threadId/settings' }

function serve(isCreator = true, settings = { is_open: true, max_members: 10, requires_approval: true, current_members: 3 }) {
  server.use(
    http.get(`${API}/student/threads/9`, () => ok(detail(isCreator))),
    http.get(`${API}/student/threads/9/settings`, () => ok({ settings })),
    http.get(`${API}/student/threads/9/members`, () => ok({ members: [{ id: 1, username: 'me', name: 'Me', avatar: null, role: 'creator', joined_at: '2026-12-01T10:00:00', messages_sent: 1 }, { id: 7, username: 'ada', name: 'Ada Lovelace', avatar: null, role: 'member', joined_at: '2026-12-02T10:00:00', messages_sent: 2 }], total: 2 })),
  )
}

describe('ThreadSettingsPage', () => {
  it('turns people away who are not the owner', async () => {
    serve(false)
    renderWithProviders(<ThreadSettingsPage />, route)
    expect(await screen.findByText('Only the owner can change settings')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Back to thread' })).toHaveAttribute('href', '/threads/9')
    expect(screen.queryByRole('button', { name: 'Delete thread' })).not.toBeInTheDocument()
  })

  it('saves edited details and only enables Save once something changed', async () => {
    serve()
    let body: unknown
    server.use(http.patch(`${API}/student/threads/9`, async ({ request }) => ((body = await request.json()), ok({ changes: ['title'] }))))
    renderWithProviders(<ThreadSettingsPage />, route)

    const save = await screen.findByRole('button', { name: 'Save changes' })
    expect(save).toBeDisabled()
    const title = screen.getByLabelText(/Title/)
    await userEvent.clear(title)
    await userEvent.type(title, 'Calculus II group')
    expect(save).toBeEnabled()
    await userEvent.click(save)

    await waitFor(() => expect(body).toEqual({ title: 'Calculus II group', description: 'Exam prep', tags: ['calculus'], max_members: 10 }))
    await waitFor(() => expect(screen.getByRole('button', { name: 'Save changes' })).toBeDisabled())
  })

  it('shows the server message when a change is refused', async () => {
    serve()
    server.use(http.patch(`${API}/student/threads/9`, () => HttpResponse.json({ status: 'error', message: 'Cannot set max below current member count' }, { status: 400 })))
    renderWithProviders(<ThreadSettingsPage />, route)
    const max = await screen.findByLabelText(/Maximum members/)
    await userEvent.clear(max)
    await userEvent.type(max, '2')
    await userEvent.click(screen.getByRole('button', { name: 'Save changes' }))
    expect(await screen.findByText('Cannot set max below current member count')).toBeInTheDocument()
  })

  it('validates before sending', async () => {
    serve()
    let patched = 0
    server.use(http.patch(`${API}/student/threads/9`, () => (patched++, ok())))
    renderWithProviders(<ThreadSettingsPage />, route)
    const title = await screen.findByLabelText(/Title/)
    await userEvent.clear(title)
    await userEvent.type(title, 'abc')
    await userEvent.click(screen.getByRole('button', { name: 'Save changes' }))
    expect(await screen.findByText('Use at least 5 characters')).toBeInTheDocument()
    expect(patched).toBe(0)
  })

  it('closes and reopens the thread and toggles approval', async () => {
    serve()
    const calls: string[] = []
    server.use(
      http.post(`${API}/student/threads/9/close`, () => (calls.push('close'), ok())),
      http.patch(`${API}/student/threads/9/settings`, async ({ request }) => (calls.push(`approval:${JSON.stringify(await request.json())}`), ok({ changes: ['requires_approval'] }))),
    )
    renderWithProviders(<ThreadSettingsPage />, route)

    const open = await screen.findByRole('switch', { name: 'Open to new members' })
    expect(open).toBeChecked()
    await userEvent.click(open)
    await waitFor(() => expect(calls).toContain('close'))

    await userEvent.click(screen.getByRole('switch', { name: 'Approve new members' }))
    await waitFor(() => expect(calls).toContain('approval:{"requires_approval":false}'))
  })

  it('puts a switch back when the server refuses', async () => {
    serve()
    server.use(http.post(`${API}/student/threads/9/close`, () => HttpResponse.json({ status: 'error', message: 'nope' }, { status: 500 })))
    renderWithProviders(<ThreadSettingsPage />, route)
    await userEvent.click(await screen.findByRole('switch', { name: 'Open to new members' }))
    await waitFor(() => expect(screen.getByRole('switch', { name: 'Open to new members' })).toBeChecked())
  })

  it('uploads a new picture', async () => {
    serve()
    let uploaded = 0
    server.use(http.post(`${API}/student/threads/9/avatar`, () => (uploaded++, ok({ avatar_url: 'https://cdn.example/a.png' }))))
    renderWithProviders(<ThreadSettingsPage />, route)
    await screen.findByRole('button', { name: 'Change picture' })
    await userEvent.upload(screen.getByLabelText('Choose a thread picture'), new File(['x'], 'a.png', { type: 'image/png' }))
    await waitFor(() => expect(uploaded).toBe(1))
  })

  it('refuses a picture that is not an image', async () => {
    serve()
    let uploaded = 0
    server.use(http.post(`${API}/student/threads/9/avatar`, () => (uploaded++, ok())))
    renderWithProviders(<ThreadSettingsPage />, route)
    await screen.findByRole('button', { name: 'Change picture' })
    await userEvent.upload(screen.getByLabelText('Choose a thread picture'), new File(['x'], 'a.pdf', { type: 'application/pdf' }), { applyAccept: false })
    expect(uploaded).toBe(0)
  })

  it('transfers ownership after confirmation', async () => {
    serve()
    let body: unknown
    server.use(http.post(`${API}/student/threads/9/transfer-ownership`, async ({ request }) => ((body = await request.json()), ok())))
    const { router } = renderWithProviders(<ThreadSettingsPage />, route)

    await userEvent.click(await screen.findByRole('combobox', { name: 'New owner' }))
    await userEvent.click(await screen.findByRole('option', { name: /Ada Lovelace/ }))
    await userEvent.click(screen.getByRole('button', { name: 'Transfer ownership' }))
    await userEvent.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Transfer' }))

    await waitFor(() => expect(router.state.location.pathname).toBe('/threads/9'))
    expect(body).toEqual({ user_id: 7 })
  })

  it('deletes the thread only after typing its title', async () => {
    serve()
    let deleted = 0
    server.use(http.delete(`${API}/student/threads/9`, () => (deleted++, ok())))
    const { router } = renderWithProviders(<ThreadSettingsPage />, route)

    await userEvent.click(await screen.findByRole('button', { name: 'Delete thread' }))
    const dialog = await screen.findByRole('dialog')
    const confirm = within(dialog).getByRole('button', { name: 'Delete forever' })
    expect(confirm).toBeDisabled()
    await userEvent.type(within(dialog).getByLabelText(/Type "Calculus group"/), 'Calculus group')
    expect(confirm).toBeEnabled()
    await userEvent.click(confirm)

    await waitFor(() => expect(router.state.location.pathname).toBe('/threads'))
    expect(deleted).toBe(1)
  })
})
