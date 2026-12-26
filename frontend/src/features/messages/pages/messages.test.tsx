import { act, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse } from 'msw'
import { beforeEach, describe, expect, it } from 'vitest'
import { RealtimeProvider } from '@/core/realtime/realtime'
import { renderWithProviders } from '@/test/render'
import { API, server } from '@/test/server'
import { MessagesRealtime } from '../components/messages-realtime'
import { FakeSocket } from '../test-socket'
import type { Conversation, DirectMessage } from '../types'
import { MessagesPage } from './messages'

// Unsent drafts are kept in localStorage on purpose; do not let one test's draft leak into the next.
beforeEach(() => localStorage.clear())

const partner = { id: 7, username: 'ada', name: 'Ada Lovelace', avatar: null, last_active: '2026-12-19T08:00:00' }
const conv = (over: Partial<Conversation> = {}): Conversation => ({
  partner, partner_online: true, unread_count: 0, is_blocked_by_me: false, blocked_by_partner: false,
  last_message: { id: 3, preview: 'See you then', sent_at: '2026-12-19T09:00:00', body: 'See you then', is_read: true, is_deleted: false, from_me: true, resources: null },
  ...over,
})
const msg = (id: number, over: Partial<DirectMessage> = {}): DirectMessage => ({
  id, sender_id: 7, receiver_id: 1, body: `message ${id}`, status: 'sent', reactions: {}, resources: [], sent_at: `2026-12-19T09:0${id}:00`,
  is_read: true, read_at: null, from_me: false, is_deleted: false, client_temp_id: null, ...over,
})

interface World {
  conversations: Conversation[]
  messages: DirectMessage[]
  hasMore?: boolean
  threadHits: number
  readPosts: number
}

function setup(world: Partial<World> = {}, route = '/messages/7', path = '/messages/:partnerId') {
  const w: World = { conversations: [conv()], messages: [msg(1), msg(2, { from_me: true, sender_id: 1, receiver_id: 7 })], threadHits: 0, readPosts: 0, ...world }
  server.use(
    http.get(`${API}/student/messages/conversations`, () =>
      HttpResponse.json({ status: 'success', data: { conversations: w.conversations, total_unread: 0, total_conversations: w.conversations.length } }),
    ),
    http.get(`${API}/student/messages/conversation/7`, ({ request }) => {
      w.threadHits += 1
      const before = new URL(request.url).searchParams.get('before_id')
      const older = [msg(0, { body: 'an older message', sent_at: '2026-12-18T09:00:00' })]
      return HttpResponse.json({
        status: 'success',
        data: {
          messages: before ? older : w.messages,
          is_blocked_by_me: false,
          blocked_by_partner: false,
          pagination: { limit: 30, has_more: !before && !!w.hasMore, next_before_id: !before && w.hasMore ? 1 : null },
        },
      })
    }),
    http.get(`${API}/student/messages/unread-count`, () => HttpResponse.json({ status: 'success', data: { unread_count: 0 } })),
    http.post(`${API}/student/messages/mark-all-read/7`, () => {
      w.readPosts += 1
      return HttpResponse.json({ status: 'success', message: 'ok' })
    }),
  )
  const fake = new FakeSocket()
  const factory = () => fake.asSocket()
  const view = renderWithProviders(
    <RealtimeProvider factory={factory}>
      <MessagesRealtime />
      <MessagesPage />
    </RealtimeProvider>,
    { route, path },
  )
  const connect = () => act(() => void fake.trigger('connect'))
  const server_ = (event: string, payload?: unknown) => act(() => void fake.trigger(event, payload))
  return { w, fake, connect, server: server_, ...view }
}

describe('MessagesPage: inbox', () => {
  it('lists conversations with preview, unread badge and a link to each', async () => {
    setup({ conversations: [conv({ unread_count: 3 }), conv({ partner: { ...partner, id: 8, name: 'Grace Hopper', username: 'grace' }, last_message: null, partner_online: false })] }, '/messages', '/messages')
    const list = await screen.findByRole('list', { name: 'Conversations' })
    const ada = within(list).getByRole('link', { name: /Ada Lovelace/ })
    expect(ada).toHaveAttribute('href', '/messages/7')
    expect(within(ada).getByText('You: See you then')).toBeInTheDocument()
    expect(within(ada).getByLabelText('3 unread')).toBeInTheDocument()
    expect(within(list).getByRole('link', { name: /Grace Hopper/ })).toHaveTextContent('Say hello')
  })

  it('filters conversations by name', async () => {
    setup({ conversations: [conv(), conv({ partner: { ...partner, id: 8, name: 'Grace Hopper', username: 'grace' } })] }, '/messages', '/messages')
    await screen.findByRole('link', { name: /Grace Hopper/ })
    await userEvent.type(screen.getByRole('searchbox', { name: 'Search conversations' }), 'grace')
    await waitFor(() => expect(screen.queryByRole('link', { name: /Ada Lovelace/ })).not.toBeInTheDocument())
  })

  it('invites you to connect when you have no conversations', async () => {
    setup({ conversations: [] }, '/messages', '/messages')
    expect(await screen.findByText('No conversations yet')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Find connections' })).toHaveAttribute('href', '/connections')
  })
})

describe('MessagesPage: conversation', () => {
  it('shows the history in order with the partner header and presence', async () => {
    setup()
    const log = await screen.findByRole('log', { name: 'Conversation with Ada Lovelace' })
    const texts = await within(log).findAllByText(/message \d/)
    expect(texts.map((t) => t.textContent)).toEqual(['message 1', 'message 2'])
    expect(screen.getByRole('link', { name: 'Ada Lovelace' })).toHaveAttribute('href', '/u/ada')
    expect(screen.getByText('Online', { selector: 'p' })).toBeInTheDocument()
  })

  it('marks unread messages as read once they are shown', async () => {
    const { w } = setup({ conversations: [conv({ unread_count: 1 })], messages: [msg(1, { is_read: false })] })
    await screen.findByText('message 1')
    await waitFor(() => expect(w.readPosts).toBe(1))
    await waitFor(() => expect(screen.queryByLabelText('1 unread')).not.toBeInTheDocument())
  })

  it('loads earlier messages without losing the current ones', async () => {
    setup({ hasMore: true })
    await userEvent.click(await screen.findByRole('button', { name: 'Load earlier messages' }))
    expect(await screen.findByText('an older message')).toBeInTheDocument()
    expect(screen.getByText('message 2')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Load earlier messages' })).not.toBeInTheDocument()
  })

  it('shows an error with retry when the conversation fails to load', async () => {
    setup()
    server.use(http.get(`${API}/student/messages/conversation/7`, () => HttpResponse.json({ status: 'error', message: 'down' }, { status: 500 })))
    expect(await screen.findByRole('button', { name: 'Try again' })).toBeInTheDocument()
  })

  it('explains why you cannot message someone who is not in your connections', async () => {
    server.use(http.get(`${API}/student/messages/can-message/7`, () => HttpResponse.json({ status: 'success', data: { can_message: false, reason: 'Not connected - send connection request to message', can_connect: false } })))
    setup({ conversations: [] })
    expect(await screen.findByText("You can't message this person yet")).toBeInTheDocument()
    expect(await screen.findByText('Not connected - send connection request to message')).toBeInTheDocument()
    expect(screen.queryByRole('textbox', { name: 'Message' })).not.toBeInTheDocument()
  })

  it('replaces the composer with an unblock link when you blocked them', async () => {
    setup({ conversations: [conv({ is_blocked_by_me: true })] })
    expect(await screen.findByRole('link', { name: 'Unblock them' })).toHaveAttribute('href', '/connections?tab=blocked')
    expect(screen.queryByRole('textbox', { name: 'Message' })).not.toBeInTheDocument()
  })
})

describe('MessagesPage: sending', () => {
  it('sends over the socket, shows it as sending, then confirmed by the server', async () => {
    const { fake, connect, server: fromServer } = setup()
    await screen.findByText('message 1')
    connect()

    await userEvent.type(screen.getByRole('textbox', { name: 'Message' }), 'Hello there')
    await userEvent.click(screen.getByRole('button', { name: 'Send message' }))

    const [sent] = fake.sentOf('send_message')
    expect(sent).toMatchObject({ receiver_id: 7, body: 'Hello there', resources: [] })
    const tempId = sent!.client_temp_id as string
    expect(tempId).toMatch(/^[A-Za-z0-9_-]{1,64}$/)
    expect(screen.getByText('Hello there')).toBeInTheDocument()
    expect(screen.getByText('Sending…')).toBeInTheDocument()
    expect(screen.getByRole('textbox', { name: 'Message' })).toHaveValue('')

    fromServer('message_sent', msg(10, { body: 'Hello there', from_me: true, sender_id: 1, receiver_id: 7, client_temp_id: tempId, is_read: false }))
    await waitFor(() => expect(screen.queryByText('Sending…')).not.toBeInTheDocument())
    expect(screen.getAllByText('Hello there')).toHaveLength(1)
  })

  it('sends on Enter but keeps a newline for Shift+Enter', async () => {
    const { fake, connect } = setup()
    await screen.findByText('message 1')
    connect()
    const box = screen.getByRole('textbox', { name: 'Message' })
    await userEvent.type(box, 'line one{Shift>}{Enter}{/Shift}line two')
    expect(fake.sentOf('send_message')).toHaveLength(0)
    await userEvent.type(box, '{Enter}')
    expect(fake.sentOf('send_message')[0]).toMatchObject({ body: 'line one\nline two' })
  })

  it('marks a message failed on message_error and retries with the same id', async () => {
    const { fake, connect, server: fromServer } = setup()
    await screen.findByText('message 1')
    connect()
    await userEvent.type(screen.getByRole('textbox', { name: 'Message' }), 'Hi{Enter}')
    const tempId = fake.sentOf('send_message')[0]!.client_temp_id

    fromServer('message_error', { message: 'You must be connected to message this user', code: 'not_connected', client_temp_id: tempId })
    expect(await screen.findByRole('alert')).toHaveTextContent('You must be connected to message this user')

    await userEvent.click(screen.getByRole('button', { name: 'Retry' }))
    expect(fake.sentOf('send_message')).toHaveLength(2)
    expect(fake.sentOf('send_message')[1]!.client_temp_id).toBe(tempId)
    expect(screen.getByText('Sending…')).toBeInTheDocument()
  })

  it('lets you discard a failed message', async () => {
    const { fake, connect, server: fromServer } = setup()
    await screen.findByText('message 1')
    connect()
    await userEvent.type(screen.getByRole('textbox', { name: 'Message' }), 'Oops{Enter}')
    fromServer('message_error', { message: 'Failed', client_temp_id: fake.sentOf('send_message')[0]!.client_temp_id })
    await userEvent.click(await screen.findByRole('button', { name: 'Delete' }))
    expect(screen.queryByText('Oops')).not.toBeInTheDocument()
  })

  it('does not send while the socket is down and keeps the draft', async () => {
    const { fake, connect, server: fromServer } = setup()
    await screen.findByText('message 1')
    connect()
    fromServer('disconnect', 'transport close')

    await userEvent.type(screen.getByRole('textbox', { name: 'Message' }), 'Draft text')
    expect(screen.getByText(/Reconnecting/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Send message' })).toBeDisabled()
    await userEvent.type(screen.getByRole('textbox', { name: 'Message' }), '{Enter}')
    expect(fake.sentOf('send_message')).toHaveLength(0)
    expect(screen.getByRole('textbox', { name: 'Message' })).toHaveValue('Draft text')
  })
})

describe('MessagesPage: live updates', () => {
  it('shows an incoming message, updates the list preview and marks it read', async () => {
    const { w, server: fromServer } = setup()
    await screen.findByText('message 1')

    fromServer('new_message', msg(11, { body: 'Are you free?', is_read: false, sent_at: '2026-12-19T10:00:00' }))
    expect(await screen.findByText('Are you free?')).toBeInTheDocument()
    expect(within(screen.getByRole('list', { name: 'Conversations' })).getByText('Are you free?')).toBeInTheDocument()
    await waitFor(() => expect(w.readPosts).toBeGreaterThan(0))
  })

  it('shows read receipts and the typing indicator', async () => {
    const { server: fromServer } = setup({ messages: [msg(1, { from_me: true, sender_id: 1, receiver_id: 7, is_read: false })] })
    await screen.findByText('message 1')
    expect(screen.getByText('Sent')).toBeInTheDocument()

    fromServer('messages_read', { message_ids: [1], reader_id: 7 })
    expect(await screen.findByText('Read')).toBeInTheDocument()

    fromServer('typing_started', { user_id: 7, user_name: 'Ada' })
    expect(await screen.findByText('Ada Lovelace is typing…')).toBeInTheDocument()
    fromServer('typing_stopped', { user_id: 7 })
    await waitFor(() => expect(screen.queryByText(/is typing/)).not.toBeInTheDocument())
  })

  it('reacts through the socket and shows the reaction the server confirms', async () => {
    const { fake, connect, server: fromServer } = setup()
    await screen.findByText('message 1')
    connect()

    await userEvent.click(screen.getAllByRole('button', { name: 'Add reaction' })[0]!)
    await userEvent.click(await screen.findByRole('menuitem', { name: 'React with love' }))
    expect(fake.sentOf('add_message_reaction')[0]).toEqual({ message_id: 1, emoji: 'love' })

    fromServer('reaction_added', { message_id: 1, reactions: { love: { count: 1, users: [1] } } })
    const chip = await screen.findByRole('button', { name: 'love, 1' })
    expect(chip).toHaveAttribute('aria-pressed', 'true')

    await userEvent.click(chip)
    expect(fake.sentOf('remove_message_reaction')[0]).toEqual({ message_id: 1 })
  })

  it('turns a message deleted for everyone into a tombstone', async () => {
    const { server: fromServer } = setup()
    await screen.findByText('message 1')
    fromServer('message_deleted_for_everyone', { message_id: 1 })
    expect(await screen.findByText('This message was deleted')).toBeInTheDocument()
    expect(screen.queryByText('message 1')).not.toBeInTheDocument()
  })

  it('updates the online dot when a connection comes or goes', async () => {
    const { server: fromServer } = setup({ conversations: [conv({ partner_online: false })] })
    await screen.findByText('message 1')
    expect(screen.queryByText('Online', { selector: 'p' })).not.toBeInTheDocument()

    fromServer('user_status_changed', { user_id: 7, is_online: true })
    expect(await screen.findByText('Online', { selector: 'p' })).toBeInTheDocument()
    fromServer('user_status_changed', { user_id: 7, is_online: false })
    await waitFor(() => expect(screen.queryByText('Online', { selector: 'p' })).not.toBeInTheDocument())
  })

  it('refetches the conversation after a reconnect', async () => {
    const { w, connect, server: fromServer } = setup()
    await screen.findByText('message 1')
    connect()
    const before = w.threadHits
    fromServer('disconnect', 'transport close')
    connect()
    await waitFor(() => expect(w.threadHits).toBeGreaterThan(before))
  })
})

describe('MessagesPage: deleting and reporting', () => {
  it('deletes your own message for everyone after confirmation', async () => {
    let deleted = 0
    server.use(http.delete(`${API}/student/messages/2/delete-for-everyone`, () => (deleted++, HttpResponse.json({ status: 'success' }))))
    setup()
    await screen.findByText('message 2')

    const mineMenu = screen.getAllByRole('button', { name: 'Message actions' })[1]!
    await userEvent.click(mineMenu)
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Delete for everyone' }))
    const dialog = await screen.findByRole('alertdialog')
    expect(deleted).toBe(0)
    await userEvent.click(within(dialog).getByRole('button', { name: 'Delete' }))

    expect(await screen.findByText('This message was deleted')).toBeInTheDocument()
    expect(deleted).toBe(1)
  })

  it('removes a message for you only', async () => {
    let deleted = 0
    server.use(http.delete(`${API}/student/messages/1/delete-for-me`, () => (deleted++, HttpResponse.json({ status: 'success' }))))
    setup()
    await screen.findByText('message 1')
    await userEvent.click(screen.getAllByRole('button', { name: 'Message actions' })[0]!)
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Delete for me' }))
    await waitFor(() => expect(screen.queryByText('message 1')).not.toBeInTheDocument())
    expect(deleted).toBe(1)
  })

  it('reports their message with a reason', async () => {
    let body: unknown
    server.use(http.post(`${API}/student/messages/report/1`, async ({ request }) => ((body = await request.json()), HttpResponse.json({ status: 'success' }))))
    setup()
    await screen.findByText('message 1')
    await userEvent.click(screen.getAllByRole('button', { name: 'Message actions' })[0]!)
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Report' }))

    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByRole('button', { name: 'Send report' })).toBeDisabled()
    await userEvent.click(within(dialog).getByRole('combobox', { name: 'Reason' }))
    await userEvent.click(await screen.findByRole('option', { name: 'Spam' }))
    await userEvent.click(within(dialog).getByRole('button', { name: 'Send report' }))

    await waitFor(() => expect(body).toEqual({ reason: 'spam' }))
  })

  it('clears the conversation after confirmation', async () => {
    let cleared = 0
    server.use(http.delete(`${API}/student/messages/clear/7`, () => (cleared++, HttpResponse.json({ status: 'success' }))))
    setup()
    await screen.findByText('message 1')
    await userEvent.click(screen.getByRole('button', { name: 'Conversation options' }))
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Clear conversation' }))
    await userEvent.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Clear' }))
    await waitFor(() => expect(cleared).toBe(1))
  })
})

describe('MessagesPage: attachments', () => {
  it('uploads a file, then sends it with the message', async () => {
    const resource = { id: 'r1', url: 'https://cdn.example/a.png', type: 'image', filename: 'a.png', size: 1, cloudinary_public_id: 'x' }
    server.use(http.post(`${API}/student/messages/resources/upload`, () => HttpResponse.json({ status: 'success', data: resource })))
    const { fake, connect } = setup()
    await screen.findByText('message 1')
    connect()

    await userEvent.upload(screen.getByLabelText('Attach files'), new File(['x'], 'a.png', { type: 'image/png' }))
    const list = await screen.findByRole('list', { name: 'Attachments' })
    await waitFor(() => expect(within(list).queryByText('Upload failed')).not.toBeInTheDocument())
    await waitFor(() => expect(screen.getByRole('button', { name: 'Send message' })).toBeEnabled())

    await userEvent.click(screen.getByRole('button', { name: 'Send message' }))
    expect(fake.sentOf('send_message')[0]).toMatchObject({ receiver_id: 7, body: '', resources: [resource] })
    expect(screen.queryByRole('list', { name: 'Attachments' })).not.toBeInTheDocument()
  })

  it('flags a failed upload and does not send it', async () => {
    server.use(http.post(`${API}/student/messages/resources/upload`, () => HttpResponse.json({ status: 'error', message: 'File type not allowed' }, { status: 400 })))
    const { fake, connect } = setup()
    await screen.findByText('message 1')
    connect()

    await userEvent.upload(screen.getByLabelText('Attach files'), new File(['x'], 'bad.exe', { type: 'application/octet-stream' }))
    expect(await screen.findByText('Upload failed')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Send message' })).toBeDisabled()
    expect(fake.sentOf('send_message')).toHaveLength(0)

    await userEvent.click(screen.getByRole('button', { name: 'Remove bad.exe' }))
    expect(screen.queryByText('Upload failed')).not.toBeInTheDocument()
  })
})

describe('MessagesPage: conversation tools', () => {
  async function openMenu(item: string) {
    await screen.findByText('message 1')
    await userEvent.click(screen.getByRole('button', { name: 'Conversation options' }))
    await userEvent.click(await screen.findByRole('menuitem', { name: item }))
    return screen.findByRole('dialog')
  }

  it('searches the conversation', async () => {
    let params: URLSearchParams | undefined
    server.use(
      http.get(`${API}/student/messages/search`, ({ request }) => {
        params = new URL(request.url).searchParams
        return HttpResponse.json({ status: 'success', data: { results: [{ message_id: 4, partner, body: 'The exam is Friday', sent_at: '2026-12-19T09:00:00', from_me: false }], count: 1 } })
      }),
    )
    setup()
    const dialog = await openMenu('Search')
    await userEvent.type(within(dialog).getByRole('textbox', { name: 'Search messages' }), 'exam{Enter}')
    expect(await within(dialog).findByText('The exam is Friday')).toBeInTheDocument()
    expect(params?.get('q')).toBe('exam')
    expect(params?.get('partner_id')).toBe('7')
  })

  it('says so when nothing matches', async () => {
    server.use(http.get(`${API}/student/messages/search`, () => HttpResponse.json({ status: 'success', data: { results: [], count: 0 } })))
    setup()
    const dialog = await openMenu('Search')
    await userEvent.type(within(dialog).getByRole('textbox', { name: 'Search messages' }), 'zzz{Enter}')
    expect(await within(dialog).findByText('No matches')).toBeInTheDocument()
  })

  it('shows shared media, filters by kind and loads more', async () => {
    const types: (string | null)[] = []
    const item = (n: number, type: string) => ({ url: `https://cdn.example/${n}`, type, name: `file${n}`, size: 100, message_id: n, sent_at: '2026-12-19T09:00:00', from_me: false })
    server.use(
      http.get(`${API}/student/messages/shared-media/7`, ({ request }) => {
        const q = new URL(request.url).searchParams
        types.push(q.get('type'))
        const page = Number(q.get('page'))
        const media = q.get('type') === 'documents' ? [item(9, 'documents')] : page === 1 ? [item(1, 'images'), item(2, 'documents')] : [item(3, 'links')]
        return HttpResponse.json({ status: 'success', data: { media, counts: { images: 1, videos: 0, documents: 2, links: 1, total: 4 }, pagination: { page, pages: 2, has_next: page === 1 && q.get('type') !== 'documents' } } })
      }),
    )
    setup()
    const dialog = await openMenu('Shared media')
    expect(await within(dialog).findByRole('link', { name: 'file1' })).toHaveAttribute('href', 'https://cdn.example/1')
    expect(within(dialog).getByRole('button', { name: 'All (4)' })).toBeInTheDocument()

    await userEvent.click(within(dialog).getByRole('button', { name: 'Load more' }))
    expect(await within(dialog).findByRole('link', { name: /file3/ })).toBeInTheDocument()

    await userEvent.click(within(dialog).getByRole('button', { name: 'Files (2)' }))
    expect(await within(dialog).findByRole('link', { name: /file9/ })).toBeInTheDocument()
    expect(types).toContain('documents')
  })

  it('shows an empty state when nothing was shared', async () => {
    server.use(http.get(`${API}/student/messages/shared-media/7`, () => HttpResponse.json({ status: 'success', data: { media: [], counts: { images: 0, videos: 0, documents: 0, links: 0, total: 0 }, pagination: { page: 1, pages: 0, has_next: false } } })))
    setup()
    const dialog = await openMenu('Shared media')
    expect(await within(dialog).findByText('Nothing shared yet')).toBeInTheDocument()
  })

  it('blocks the person after confirmation', async () => {
    let blocked = 0
    server.use(http.post(`${API}/student/messages/block/7`, () => (blocked++, HttpResponse.json({ status: 'success', message: 'User blocked from messaging' }))))
    setup()
    await screen.findByText('message 1')
    await userEvent.click(screen.getByRole('button', { name: 'Conversation options' }))
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Block' }))
    const dialog = await screen.findByRole('alertdialog')
    expect(blocked).toBe(0)
    await userEvent.click(within(dialog).getByRole('button', { name: 'Block' }))
    await waitFor(() => expect(blocked).toBe(1))
  })
})
