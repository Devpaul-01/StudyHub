import { act, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse } from 'msw'
import { beforeEach, describe, expect, it } from 'vitest'
import { RealtimeProvider } from '@/core/realtime/realtime'
import { renderWithProviders } from '@/test/render'
import { API, server } from '@/test/server'
import { FakeSocket } from '../test-socket'
import type { ChatMessage, ThreadDetail, ThreadUserStatus } from '../types'
import { ThreadRoomPage } from './thread-room'

// Unsent drafts are kept in localStorage on purpose; do not let one test's draft leak into the next.
beforeEach(() => localStorage.clear())

const ok = (data: unknown) => HttpResponse.json({ status: 'success', data })
const person = { id: 7, name: 'Ada Lovelace', username: 'ada', avatar: null }
const detail = (over: Partial<ThreadDetail> = {}): ThreadDetail => ({
  id: 9, title: 'Calculus group', description: 'Exam prep', department: 'Maths', tags: ['calculus'], avatar: null, is_open: true, member_count: 3, max_members: 10,
  is_full: false, requires_approval: false, created_at: '2026-12-01T10:00:00', last_activity: '2026-12-19T10:00:00', creator_id: 7, creator: person, post: null, is_standalone: true, ...over,
})
const status = (over: Partial<ThreadUserStatus> = {}): ThreadUserStatus => ({ is_member: true, is_creator: false, your_role: 'member', has_pending_request: false, can_join: false, requires_approval: false, ...over })
const msg = (id: number, over: Partial<ChatMessage> = {}): ChatMessage => ({
  id, thread_id: 9, sender_id: 7, sender: person, text_content: `message ${id}`, is_ai_response: false, is_edited: false, is_pinned: false, reply_to: null, reply_to_id: null,
  attachments: [], reactions: {}, status: 'sent', sent_at: `2026-12-19T10:0${id}:00Z`, edited_at: null, ...over,
})

interface World {
  thread: ThreadDetail
  status: ThreadUserStatus
  messages: ChatMessage[]
  hasMore?: boolean
  pinned: unknown[]
  chatHits: number
}

function setup(w: Partial<World> = {}, route = '/threads/9') {
  const world: World = { thread: detail(), status: status(), messages: [msg(1), msg(2, { sender_id: 1, sender: { id: 1, name: 'Me', username: 'me', avatar: null } })], pinned: [], chatHits: 0, ...w }
  server.use(
    http.get(`${API}/student/threads/9`, () => ok({ thread: world.thread, user_status: world.status })),
    http.get(`${API}/student/threads/9/messages`, ({ request }) => {
      world.chatHits += 1
      const before = new URL(request.url).searchParams.get('before_id')
      const older = [msg(0, { text_content: 'an older message', sent_at: '2026-12-18T10:00:00Z' })]
      return ok({ messages: before ? older : world.messages, has_more: !before && !!world.hasMore, oldest_id: before ? 0 : world.messages[0]?.id ?? null, newest_id: null, pinned_messages: [] })
    }),
    http.get(`${API}/student/threads/9/messages/pinned`, () => ok({ pinned_messages: world.pinned })),
    http.get(`${API}/student/threads/my-threads`, () => ok({ threads: [], total: 0 })),
  )
  const fake = new FakeSocket()
  const factory = () => fake.asSocket()
  const view = renderWithProviders(
    <RealtimeProvider factory={factory}>
      <ThreadRoomPage />
    </RealtimeProvider>,
    { route, path: '/threads/:threadId' },
  )
  const connect = () => act(() => void fake.trigger('connect'))
  const fromServer = (event: string, payload?: unknown) => act(() => void fake.trigger(event, payload))
  return { world, fake, connect, fromServer, ...view }
}

describe('ThreadRoomPage: joining', () => {
  it('shows a join gate to non-members', async () => {
    setup({ status: status({ is_member: false, your_role: null, can_join: true }) })
    expect(await screen.findByRole('heading', { name: 'Calculus group' })).toBeInTheDocument()
    expect(screen.getByText('Exam prep')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Join' })).toBeInTheDocument()
    expect(screen.queryByRole('textbox', { name: 'Message' })).not.toBeInTheDocument()
  })

  it('explains when a thread is full or closed', async () => {
    setup({ thread: detail({ is_full: true, member_count: 10 }), status: status({ is_member: false, your_role: null, can_join: false }) })
    expect(await screen.findByText('This thread is full.')).toBeInTheDocument()
  })

  it('shows an error state when the thread does not exist', async () => {
    server.use(http.get(`${API}/student/threads/9`, () => HttpResponse.json({ status: 'error', message: 'Thread not found' }, { status: 404 })))
    renderWithProviders(<RealtimeProvider factory={() => new FakeSocket().asSocket()}><ThreadRoomPage /></RealtimeProvider>, { route: '/threads/9', path: '/threads/:threadId' })
    expect(await screen.findByRole('button', { name: 'Try again' })).toBeInTheDocument()
  })

  it('rejects a link with a non-numeric id', () => {
    renderWithProviders(<RealtimeProvider factory={() => new FakeSocket().asSocket()}><ThreadRoomPage /></RealtimeProvider>, { route: '/threads/abc', path: '/threads/:threadId' })
    expect(screen.getByText('Thread not found')).toBeInTheDocument()
  })
})

describe('ThreadRoomPage: reading', () => {
  it('shows the history in order and joins the live room once connected', async () => {
    const { fake, connect } = setup()
    const log = await screen.findByRole('log', { name: 'Messages in Calculus group' })
    const texts = await within(log).findAllByText(/message \d/)
    expect(texts.map((t) => t.textContent)).toEqual(['message 1', 'message 2'])
    expect(screen.getByText('3 members')).toBeInTheDocument()

    connect()
    expect(fake.sentOf('join_thread_room')).toEqual([{ thread_id: 9 }])
    await waitFor(() => expect(fake.sentOf('mark_thread_read')).toEqual([{ thread_id: 9 }]))
  })

  it('loads earlier messages', async () => {
    setup({ hasMore: true })
    await userEvent.click(await screen.findByRole('button', { name: 'Load earlier messages' }))
    expect(await screen.findByText('an older message')).toBeInTheDocument()
    expect(screen.getByText('message 2')).toBeInTheDocument()
  })

  it('leaves the room when you navigate away', async () => {
    const { fake, connect, unmount } = setup()
    await screen.findByText('message 1')
    connect()
    unmount()
    expect(fake.sentOf('leave_thread_room')).toEqual([{ thread_id: 9 }])
  })
})

describe('ThreadRoomPage: sending', () => {
  it('shows your message at once and confirms it from the room broadcast', async () => {
    const { fake, connect, fromServer } = setup()
    await screen.findByText('message 1')
    connect()

    await userEvent.type(screen.getByRole('textbox', { name: 'Message' }), 'Hello group')
    await userEvent.click(screen.getByRole('button', { name: 'Send message' }))

    const [sent] = fake.sentOf('send_thread_message')
    expect(sent).toMatchObject({ thread_id: 9, text_content: 'Hello group', reply_to_id: null, attachments: [] })
    expect(screen.getByText('Sending…')).toBeInTheDocument()

    fromServer('new_thread_message', msg(20, { sender_id: 1, sender: { id: 1, name: 'Me', username: 'me', avatar: null }, text_content: 'Hello group', client_temp_id: sent!.client_temp_id as string }))
    await waitFor(() => expect(screen.queryByText('Sending…')).not.toBeInTheDocument())
    expect(screen.getAllByText('Hello group')).toHaveLength(1)
  })

  it('fails on thread_message_error and retries with the same id', async () => {
    const { fake, connect, fromServer } = setup()
    await screen.findByText('message 1')
    connect()
    await userEvent.type(screen.getByRole('textbox', { name: 'Message' }), 'Hi{Enter}')
    const tempId = fake.sentOf('send_thread_message')[0]!.client_temp_id

    fromServer('thread_message_error', { message: 'Slow down — max 30 messages per minute', client_temp_id: tempId })
    expect(await screen.findByRole('alert')).toHaveTextContent('Slow down')

    await userEvent.click(screen.getByRole('button', { name: 'Retry' }))
    expect(fake.sentOf('send_thread_message')).toHaveLength(2)
    expect(fake.sentOf('send_thread_message')[1]!.client_temp_id).toBe(tempId)
  })

  it('replies to a message', async () => {
    const { fake, connect } = setup()
    await screen.findByText('message 1')
    connect()
    await userEvent.click(screen.getAllByRole('button', { name: 'Message actions' })[0]!)
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Reply' }))
    expect(screen.getByText(/Replying to Ada Lovelace/)).toBeInTheDocument()
    await userEvent.type(screen.getByRole('textbox', { name: 'Message' }), 'Agreed{Enter}')
    expect(fake.sentOf('send_thread_message')[0]).toMatchObject({ reply_to_id: 1, text_content: 'Agreed' })
    expect(screen.queryByText(/Replying to/)).not.toBeInTheDocument()
  })

  it('holds the draft and does not send while disconnected', async () => {
    const { fake, connect, fromServer } = setup()
    await screen.findByText('message 1')
    connect()
    fromServer('disconnect', 'transport close')
    await userEvent.type(screen.getByRole('textbox', { name: 'Message' }), 'Draft{Enter}')
    expect(screen.getByText(/Reconnecting/)).toBeInTheDocument()
    expect(fake.sentOf('send_thread_message')).toHaveLength(0)
    expect(screen.getByRole('textbox', { name: 'Message' })).toHaveValue('Draft')
  })
})

describe('ThreadRoomPage: live updates', () => {
  it('shows incoming, edited, deleted messages and typing', async () => {
    const { fromServer } = setup()
    await screen.findByText('message 1')

    fromServer('new_thread_message', msg(30, { text_content: 'Anyone here?' }))
    expect(await screen.findByText('Anyone here?')).toBeInTheDocument()

    fromServer('thread_message_edited', { message_id: 30, text_content: 'Anyone around?', edited_at: '2026-12-19T11:00:00Z' })
    expect(await screen.findByText('Anyone around?')).toBeInTheDocument()
    expect(screen.getByText('edited')).toBeInTheDocument()

    fromServer('thread_message_deleted', { message_id: 30, deleted_by: 7 })
    await waitFor(() => expect(screen.queryByText('Anyone around?')).not.toBeInTheDocument())

    fromServer('thread_typing_started', { thread_id: 9, user_id: 7, user_name: 'Ada' })
    expect(await screen.findByText('Ada is typing…')).toBeInTheDocument()
    fromServer('thread_typing_stopped', { thread_id: 9, user_id: 7 })
    await waitFor(() => expect(screen.queryByText('Ada is typing…')).not.toBeInTheDocument())
  })

  it('ignores messages that belong to another thread', async () => {
    const { fromServer } = setup()
    await screen.findByText('message 1')
    fromServer('new_thread_message', msg(31, { thread_id: 55, text_content: 'Wrong room' }))
    expect(screen.queryByText('Wrong room')).not.toBeInTheDocument()
  })

  it('reacts through the socket and shows the confirmed reaction', async () => {
    const { fake, connect, fromServer } = setup()
    await screen.findByText('message 1')
    connect()
    await userEvent.click(screen.getAllByRole('button', { name: 'Add reaction' })[0]!)
    await userEvent.click(await screen.findByRole('menuitem', { name: 'React with 🔥' }))
    expect(fake.sentOf('add_thread_reaction')[0]).toEqual({ message_id: 1, emoji: '🔥' })

    fromServer('thread_reactions_updated', { message_id: 1, reactions: { '🔥': { emoji: '🔥', count: 1, users: [1] } } })
    const chip = await screen.findByRole('button', { name: '🔥, 1' })
    expect(chip).toHaveAttribute('aria-pressed', 'true')
    await userEvent.click(chip)
    expect(fake.sentOf('remove_thread_reaction')[0]).toEqual({ message_id: 1 })
  })

  it('refetches and rejoins the room after a reconnect', async () => {
    const { world, fake, connect, fromServer } = setup()
    await screen.findByText('message 1')
    connect()
    const before = world.chatHits
    fromServer('disconnect', 'transport close')
    connect()
    await waitFor(() => expect(world.chatHits).toBeGreaterThan(before))
    expect(fake.sentOf('join_thread_room')).toHaveLength(2)
  })

  it('takes you out when you are removed or the thread is deleted', async () => {
    const { fromServer, router } = setup()
    await screen.findByText('message 1')
    fromServer('thread_member_removed', { thread_id: 9, user_id: 1 })
    await waitFor(() => expect(router.state.location.pathname).toBe('/threads'))
  })

  it('takes you out when the thread is deleted', async () => {
    const { fromServer, router } = setup()
    await screen.findByText('message 1')
    fromServer('thread_deleted', { thread_id: 9, title: 'Calculus group' })
    await waitFor(() => expect(router.state.location.pathname).toBe('/threads'))
  })
})

describe('ThreadRoomPage: moderation and membership', () => {
  it('lets moderators pin and shows pinned messages', async () => {
    const { fake, connect, fromServer } = setup({ status: status({ your_role: 'moderator' }) })
    await screen.findByText('message 1')
    connect()
    await userEvent.click(screen.getAllByRole('button', { name: 'Message actions' })[0]!)
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Pin' }))
    expect(fake.sentOf('pin_thread_message')[0]).toEqual({ message_id: 1 })

    server.use(http.get(`${API}/student/threads/9/messages/pinned`, () => ok({ pinned_messages: [{ id: 1, text_content: 'message 1', sender: { id: 7, name: 'Ada Lovelace' }, pinned_by: { id: 7, name: 'Ada Lovelace' }, sent_at: '2026-12-19T10:01:00Z', attachment_url: null }] })))
    fromServer('thread_message_pinned', { message_id: 1, is_pinned: true, pinned_by: 7, text: 'message 1', sender: 'Ada Lovelace' })
    await userEvent.click(await screen.findByRole('button', { name: 'Pinned messages, 1' }))
    expect(await screen.findByText('Pinned by Ada Lovelace')).toBeInTheDocument()
  })

  it('does not offer pinning or deleting others messages to ordinary members', async () => {
    setup()
    await screen.findByText('message 1')
    await userEvent.click(screen.getAllByRole('button', { name: 'Message actions' })[0]!)
    await screen.findByRole('menuitem', { name: 'Reply' })
    expect(screen.queryByRole('menuitem', { name: 'Pin' })).not.toBeInTheDocument()
    expect(screen.queryByRole('menuitem', { name: 'Delete' })).not.toBeInTheDocument()
  })

  it('edits your own message', async () => {
    let body: unknown
    server.use(http.patch(`${API}/student/threads/9/messages/2`, async ({ request }) => ((body = await request.json()), ok({}))))
    setup({ messages: [msg(2, { sender_id: 1, sender: { id: 1, name: 'Me', username: 'me', avatar: null }, sent_at: new Date().toISOString() })] })
    await screen.findByText('message 2')
    await userEvent.click(screen.getByRole('button', { name: 'Message actions' }))
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Edit' }))
    const box = screen.getByRole('textbox', { name: 'Edit message' })
    await userEvent.clear(box)
    await userEvent.type(box, 'message two')
    await userEvent.click(screen.getByRole('button', { name: 'Save' }))
    expect(await screen.findByText('message two')).toBeInTheDocument()
    expect(body).toEqual({ text_content: 'message two' })
  })

  it('deletes your own message after confirmation', async () => {
    let deleted = 0
    server.use(http.delete(`${API}/student/threads/9/messages/2`, () => (deleted++, ok({}))))
    setup()
    await screen.findByText('message 2')
    const mine = screen.getAllByRole('button', { name: 'Message actions' })[1]!
    await userEvent.click(mine)
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Delete' }))
    await userEvent.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Delete' }))
    await waitFor(() => expect(screen.queryByText('message 2')).not.toBeInTheDocument())
    expect(deleted).toBe(1)
  })

  it('lets the owner manage roles and remove members', async () => {
    const calls: string[] = []
    const members = [
      { id: 1, username: 'me', name: 'Me', avatar: null, role: 'creator', joined_at: '2026-12-01T10:00:00', messages_sent: 3 },
      { id: 7, username: 'ada', name: 'Ada Lovelace', avatar: null, role: 'member', joined_at: '2026-12-02T10:00:00', messages_sent: 5 },
    ]
    server.use(
      http.get(`${API}/student/threads/9/members`, () => ok({ members, total: 2 })),
      http.patch(`${API}/student/threads/9/members/7/role`, async ({ request }) => (calls.push(`role:${JSON.stringify(await request.json())}`), ok({}))),
      http.delete(`${API}/student/threads/9/remove/7`, () => (calls.push('remove'), ok({}))),
    )
    setup({ status: status({ is_creator: true, your_role: 'creator' }) })
    await screen.findByText('message 1')
    await userEvent.click(screen.getByRole('button', { name: 'Thread options' }))
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Members' }))

    const dialog = await screen.findByRole('dialog')
    await userEvent.click(await within(dialog).findByRole('button', { name: 'Make moderator Ada Lovelace' }))
    await waitFor(() => expect(calls).toEqual(['role:{"role":"moderator"}']))

    await userEvent.click(within(dialog).getByRole('button', { name: 'Remove Ada Lovelace' }))
    await userEvent.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Remove' }))
    await waitFor(() => expect(calls).toContain('remove'))
  })

  it('searches the thread', async () => {
    server.use(http.get(`${API}/student/threads/9/messages/search`, ({ request }) => ok({ results: new URL(request.url).searchParams.get('q') === 'exam' ? [{ id: 4, text_content: 'The exam is Friday', sender: { id: 7, name: 'Ada Lovelace', avatar: null }, sent_at: '2026-12-19T10:00:00Z', is_pinned: false }] : [], total: 1, query: 'exam' })))
    setup()
    await screen.findByText('message 1')
    await userEvent.click(screen.getByRole('button', { name: 'Thread options' }))
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Search' }))
    const dialog = await screen.findByRole('dialog')
    await userEvent.type(within(dialog).getByRole('textbox', { name: 'Search messages' }), 'exam{Enter}')
    expect(await within(dialog).findByText('The exam is Friday')).toBeInTheDocument()
  })

  it('leaves the thread after confirmation', async () => {
    let left = 0
    server.use(http.post(`${API}/student/threads/9/leave`, () => (left++, ok({}))))
    const { router } = setup()
    await screen.findByText('message 1')
    await userEvent.click(screen.getByRole('button', { name: 'Thread options' }))
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Leave thread' }))
    await userEvent.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Leave' }))
    await waitFor(() => expect(router.state.location.pathname).toBe('/threads'))
    expect(left).toBe(1)
  })

  it('offers the owner settings instead of leaving', async () => {
    setup({ status: status({ is_creator: true, your_role: 'creator' }) })
    await screen.findByText('message 1')
    await userEvent.click(screen.getByRole('button', { name: 'Thread options' }))
    expect(await screen.findByRole('menuitem', { name: 'Settings' })).toHaveAttribute('href', '/threads/9/settings')
    expect(screen.queryByRole('menuitem', { name: 'Leave thread' })).not.toBeInTheDocument()
  })
})

describe('ThreadRoomPage: attachments', () => {
  it('uploads a file and sends it with the message', async () => {
    const attachment = { attachment_url: 'https://cdn.example/n.pdf', attachment_name: 'notes.pdf', attachment_type: 'document', attachment_size: 10, cloudinary_public_id: 'n' }
    server.use(http.post(`${API}/student/threads/9/messages/upload`, () => ok(attachment)))
    const { fake, connect } = setup()
    await screen.findByText('message 1')
    connect()

    await userEvent.upload(screen.getByLabelText('Attach files'), new File(['x'], 'notes.pdf', { type: 'application/pdf' }))
    await waitFor(() => expect(screen.getByRole('button', { name: 'Send message' })).toBeEnabled())
    await userEvent.click(screen.getByRole('button', { name: 'Send message' }))

    expect(fake.sentOf('send_thread_message')[0]).toMatchObject({ thread_id: 9, text_content: '', attachments: [attachment] })
    expect(await screen.findByRole('link', { name: /notes\.pdf/ })).toHaveAttribute('href', 'https://cdn.example/n.pdf')
  })

  it('flags a failed upload', async () => {
    server.use(http.post(`${API}/student/threads/9/messages/upload`, () => HttpResponse.json({ status: 'error', message: 'Too large' }, { status: 413 })))
    const { connect } = setup()
    await screen.findByText('message 1')
    connect()
    await userEvent.upload(screen.getByLabelText('Attach files'), new File(['x'], 'big.zip', { type: 'application/zip' }))
    expect(await screen.findByText('Upload failed')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Send message' })).toBeDisabled()
  })
})

describe('ThreadRoomPage: adding people and meeting notes', () => {
  const connections = [
    { id: 1, user: { id: 7, name: 'Ada Lovelace', username: 'ada', avatar: null } },
    { id: 2, user: { id: 8, name: 'Grace Hopper', username: 'grace', avatar: null } },
  ]
  const asModerator = () => setup({ status: status({ your_role: 'moderator' }), thread: detail({ members: [{ id: 7, username: 'ada', name: 'Ada Lovelace', avatar: null, role: 'creator', joined_at: '2026-12-01T10:00:00', messages_sent: 1 }] }) })

  it('adds connections who are not in the thread yet', async () => {
    let body: unknown
    server.use(
      http.get(`${API}/student/connections/list`, () => HttpResponse.json({ status: 'success', data: connections, total: 2, has_more: false, next_cursor: null })),
      http.post(`${API}/student/threads/9/members/add`, async ({ request }) => ((body = await request.json()), ok({ added: [{ id: 8, username: 'grace', name: 'Grace Hopper', avatar: null }], skipped: [] }))),
    )
    asModerator()
    await screen.findByText('message 1')
    await userEvent.click(screen.getByRole('button', { name: 'Thread options' }))
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Add people' }))

    const dialog = await screen.findByRole('dialog')
    expect(await within(dialog).findByRole('checkbox', { name: /Grace Hopper/ })).toBeInTheDocument()
    expect(within(dialog).queryByRole('checkbox', { name: /Ada Lovelace/ })).not.toBeInTheDocument()
    expect(within(dialog).getByRole('button', { name: 'Add' })).toBeDisabled()

    await userEvent.click(within(dialog).getByRole('checkbox', { name: /Grace Hopper/ }))
    await userEvent.click(within(dialog).getByRole('button', { name: 'Add 1' }))
    await waitFor(() => expect(body).toEqual({ user_ids: [8] }))
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
  })

  it('does not offer Add people to ordinary members', async () => {
    setup()
    await screen.findByText('message 1')
    await userEvent.click(screen.getByRole('button', { name: 'Thread options' }))
    await screen.findByRole('menuitem', { name: 'Members' })
    expect(screen.queryByRole('menuitem', { name: 'Add people' })).not.toBeInTheDocument()
  })

  it('lists past meeting notes and generates new ones', async () => {
    let body: unknown
    const notes = [{ id: 1, notes_json: { topics_discussed: ['Integrals'], decisions_made: ['Meet Friday'], action_items: ['Read ch. 4'], open_questions: [], summary: 'We reviewed integrals.' }, message_count: 40, message_range: 50, created_at: '2026-12-19T09:00:00' }]
    server.use(
      http.get(`${API}/student/threads/9/meeting-notes`, () => ok({ notes, total: 1 })),
      http.post(`${API}/student/threads/9/meeting-notes`, async ({ request }) => ((body = await request.json()), ok({ notes: notes[0]!.notes_json, message_count: 40, note_id: 2 }))),
    )
    setup()
    await screen.findByText('message 1')
    await userEvent.click(screen.getByRole('button', { name: 'Thread options' }))
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Meeting notes' }))

    const dialog = await screen.findByRole('dialog')
    expect(await within(dialog).findByText('We reviewed integrals.')).toBeInTheDocument()
    expect(within(dialog).getByText('Meet Friday')).toBeInTheDocument()

    await userEvent.click(within(dialog).getByRole('button', { name: 'Generate notes' }))
    await waitFor(() => expect(body).toEqual({ message_range: 50 }))
  })

  it('shows an empty state before any notes exist', async () => {
    server.use(http.get(`${API}/student/threads/9/meeting-notes`, () => ok({ notes: [], total: 0 })))
    setup()
    await screen.findByText('message 1')
    await userEvent.click(screen.getByRole('button', { name: 'Thread options' }))
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Meeting notes' }))
    expect(await screen.findByText('No notes yet')).toBeInTheDocument()
  })
})
