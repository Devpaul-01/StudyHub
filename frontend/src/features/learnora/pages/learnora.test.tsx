import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse } from 'msw'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { api } from '@/core/api'
import type { SseEvent } from '@/core/api/sse'
import { API, server } from '@/test/server'
import { makeUser, renderWithProviders } from '@/test/render'
import type { ChatMessage, ConversationPage } from '../types'
import { LearnoraPage } from './learnora'

const BASE = `${API}/student/learnora/api`
const ok = (data: unknown, extra: object = {}) => HttpResponse.json({ status: 'success', data, ...extra })
const quota = (remaining = 40) => ({ user_quota: { daily_used: 50 - remaining, daily_limit: 50, remaining, reset_date: null } })

/** A response body that emits each SSE event, then closes. */
function sse(events: object[]) {
  const enc = new TextEncoder()
  return new HttpResponse(
    new ReadableStream({
      start(c) {
        for (const e of events) c.enqueue(enc.encode(`data: ${JSON.stringify(e)}\n\n`))
        c.close()
      },
    }),
    { headers: { 'Content-Type': 'text/event-stream' } },
  )
}

const msg = (role: 'user' | 'assistant', content: string, over: Partial<ChatMessage> = {}): ChatMessage => ({ role, content, timestamp: `2026-12-18T10:0${role === 'user' ? 0 : 1}:00`, ...over })
const conversation = (id: number, messages: ChatMessage[], over: Partial<ConversationPage> = {}): ConversationPage => ({
  id, title: 'Eigenvalues', messages, pagination: { page: 1, per_page: 50, total_messages: messages.length, has_more: false }, total_messages: messages.length,
  tokens_used: 10, is_last_message_complete: true, last_message_at: '2026-12-18T10:01:00', created_at: '2026-12-18T10:00:00', ...over,
})

function base(extra: Parameters<typeof server.use> = [] as never) {
  // Per-test handlers go first: MSW uses the first one that matches.
  server.use(
    ...extra,
    http.get(`${BASE}/conversation/list`, () => ok([{ conversation_id: 1, title: 'Eigenvalues', total_messages: 2, tokens_used: 10, is_last_message_complete: true, last_message_at: '2026-12-18T10:01:00', created_at: '2026-12-18T10:00:00' }], { count: 1 })),
    http.get(`${BASE}/stats`, () => ok(quota())),
  )
}

/**
 * jsdom's File cannot be encoded by fetch inside Vitest, so tests that attach files replace the transport
 * and inspect the exact FormData handed to `api.stream` (the same object the real fetch would send).
 */
function fakeStream(...turns: object[][]) {
  const bodies: FormData[] = []
  let call = 0
  vi.spyOn(api, 'stream').mockImplementation((async function* (_path: string, opts?: { body?: unknown }) {
    bodies.push(opts?.body as FormData)
    for (const e of turns[Math.min(call++, turns.length - 1)] ?? []) yield { event: 'message', data: JSON.stringify(e) } satisfies SseEvent
  }) as unknown as typeof api.stream)
  return bodies
}

const renderAt = (url: string) => renderWithProviders(<LearnoraPage />, { route: url, path: '/learnora/:conversationId?', user: makeUser({ id: 1 }) })
const type = async (text: string) => userEvent.type(screen.getByRole('textbox', { name: 'Message Learnora' }), text)
const send = () => userEvent.click(screen.getByRole('button', { name: /send/i }))

describe('a new chat', () => {
  it('creates the conversation, streams the reply and opens the saved conversation', async () => {
    const seen: { form?: FormData; created: number } = { created: 0 }
    let stored = false
    base([
      http.post(`${BASE}/conversation/new`, () => { seen.created += 1; return HttpResponse.json({ status: 'success', data: { conversation_id: 9, title: null } }, { status: 201 }) }),
      http.post(`${BASE}/chat`, async ({ request }) => {
        seen.form = await request.formData()
        stored = true
        return sse([{ type: 'start', model: 'm', provider: 'p' }, { content: 'Eigenvalues are ' }, { content: 'scaling factors.' }, { type: 'done', complete: true, can_continue: false, quota: { daily_used: 11, daily_limit: 50, remaining: 39 } }])
      }),
      http.get(`${BASE}/conversations/9`, () => ok(conversation(9, stored ? [msg('user', 'What is an eigenvalue?'), msg('assistant', 'Eigenvalues are scaling factors.')] : []))),
      // the server counts the turn, so stats read 39 once it has been charged
      http.get(`${BASE}/stats`, () => ok(quota(stored ? 39 : 40))),
    ])
    renderAt('/learnora')

    expect(await screen.findByText('Ask Learnora anything')).toBeInTheDocument()
    await type('What is an eigenvalue?')
    await send()

    await waitFor(() => expect(screen.getByText('Eigenvalues are scaling factors.')).toBeInTheDocument())
    expect(seen.created).toBe(1)
    expect(seen.form?.get('conversation_id')).toBe('9')
    expect(seen.form?.get('message')).toBe('What is an eigenvalue?')
    expect(seen.form?.get('mode')).toBe('fast_response')
    expect(await screen.findByRole('heading', { level: 1, name: 'Eigenvalues' })).toBeInTheDocument()
    expect(await screen.findByText('39 of 50 messages left today')).toBeInTheDocument()
  })

  it('keeps a follow-up the person started typing while the first reply was streaming', async () => {
    const enc = new TextEncoder()
    let stored = false
    base([
      http.post(`${BASE}/conversation/new`, () => HttpResponse.json({ status: 'success', data: { conversation_id: 9, title: null } }, { status: 201 })),
      http.post(`${BASE}/chat`, () => {
        stored = true
        return new HttpResponse(
          new ReadableStream({
            async start(c) {
              c.enqueue(enc.encode(`data: ${JSON.stringify({ content: 'First answer.' })}\n\n`))
              await new Promise((r) => setTimeout(r, 400))
              c.enqueue(enc.encode(`data: ${JSON.stringify({ type: 'done', complete: true, can_continue: false })}\n\n`))
              c.close()
            },
          }),
          { headers: { 'Content-Type': 'text/event-stream' } },
        )
      }),
      http.get(`${BASE}/conversations/9`, () => ok(conversation(9, stored ? [msg('user', 'First question'), msg('assistant', 'First answer.')] : []))),
    ])
    renderAt('/learnora')
    await screen.findByText('Ask Learnora anything')
    await type('First question')
    await send()
    await screen.findByText('First answer.')
    await type('and my follow-up')
    // the page moves to the saved conversation; the half-written message must still be there
    await waitFor(() => expect(screen.getByRole('heading', { level: 1, name: 'Eigenvalues' })).toBeInTheDocument())
    expect(screen.getByRole('textbox', { name: 'Message Learnora' })).toHaveValue('and my follow-up')
  })

  it('never disables the composer while moving to the chat it just created', async () => {
    base([
      http.post(`${BASE}/conversation/new`, () => HttpResponse.json({ status: 'success', data: { conversation_id: 9, title: null } }, { status: 201 })),
      http.post(`${BASE}/chat`, () => sse([{ content: 'First answer.' }, { type: 'done', complete: true, can_continue: false }])),
      http.get(`${BASE}/conversations/9`, async () => {
        await new Promise((r) => setTimeout(r, 100))
        return ok(conversation(9, [msg('user', 'First question'), msg('assistant', 'First answer.')]))
      }),
    ])
    renderAt('/learnora')
    await screen.findByText('Ask Learnora anything')
    const box = screen.getByRole<HTMLTextAreaElement>('textbox', { name: 'Message Learnora' })
    let disabled = false
    const watch = new MutationObserver(() => { disabled ||= box.disabled })
    watch.observe(box, { attributes: true, attributeFilter: ['disabled'] })
    await type('First question')
    await send()
    await screen.findByRole('heading', { level: 1, name: 'Eigenvalues' })
    watch.disconnect()
    expect(disabled).toBe(false)
  })

  it('sends on Enter, keeps Shift+Enter for new lines, and ignores an empty message', async () => {
    let posts = 0
    base([
      http.post(`${BASE}/conversation/new`, () => HttpResponse.json({ status: 'success', data: { conversation_id: 9, title: null } }, { status: 201 })),
      http.post(`${BASE}/chat`, () => { posts += 1; return sse([{ type: 'done', complete: true, can_continue: false }]) }),
      http.get(`${BASE}/conversations/9`, () => ok(conversation(9, []))),
    ])
    renderAt('/learnora')
    await screen.findByText('Ask Learnora anything')
    expect(screen.getByRole('button', { name: /send/i })).toBeDisabled()
    await type('line one{Shift>}{Enter}{/Shift}line two')
    expect(screen.getByRole('textbox', { name: 'Message Learnora' })).toHaveValue('line one\nline two')
    await userEvent.type(screen.getByRole('textbox', { name: 'Message Learnora' }), '{Enter}')
    await waitFor(() => expect(posts).toBe(1))
  })
})

describe('attachments', () => {
  afterEach(() => vi.restoreAllMocks())
  it('sends every file under its own field and shows the chips', async () => {
    base([http.get(`${BASE}/conversations/1`, () => ok(conversation(1, [msg('user', 'hi'), msg('assistant', 'hello')])))])
    const bodies = fakeStream([{ content: 'ok' }, { type: 'done', complete: true, can_continue: false }])
    renderAt('/learnora/1')
    await screen.findByText('hello')
    await userEvent.upload(screen.getByLabelText('Attach files'), [new File(['print(1)'], 'a.py'), new File(['notes'], 'notes.txt')], { applyAccept: false })
    expect(screen.getByRole('button', { name: 'Remove a.py' })).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Remove notes.txt' }))
    await userEvent.upload(screen.getByLabelText('Attach files'), new File(['x'], 'b.txt'), { applyAccept: false })
    await type('check these')
    await send()
    await waitFor(() => expect(bodies).toHaveLength(1))
    const form = bodies[0]!
    expect(Array.from(form.keys()).filter((k) => k.startsWith('file_'))).toEqual(['file_0', 'file_1'])
    expect((form.get('file_0') as File).name).toBe('a.py')
    expect((form.get('file_1') as File).name).toBe('b.txt')
    expect(form.get('message')).toBe('check these')
    // the chips are cleared once the message is sent
    expect(screen.queryByRole('button', { name: 'Remove a.py' })).not.toBeInTheDocument()
  })

  it('rejects unsupported files and more than five before sending', async () => {
    base([http.get(`${BASE}/conversations/1`, () => ok(conversation(1, [msg('user', 'hi'), msg('assistant', 'hello')])))])
    renderAt('/learnora/1')
    await screen.findByText('hello')
    const input = screen.getByLabelText('Attach files')
    await userEvent.upload(input, new File(['x'], 'virus.exe'), { applyAccept: false })
    expect(await screen.findByRole('alert')).toHaveTextContent(/isn’t a supported file type/)
    await userEvent.upload(input, Array.from({ length: 6 }, (_, i) => new File(['x'], `f${i}.txt`)), { applyAccept: false })
    expect(await screen.findByText(/up to 5 files/)).toBeInTheDocument()
  })
})

describe('Stop', () => {
  it('aborts the stream without showing an error and keeps what was written', async () => {
    let stopped = false
    let partialStored = false
    const enc = new TextEncoder()
    base([
      http.get(`${BASE}/conversations/1`, () => ok(conversation(1, partialStored ? [msg('user', 'Explain'), msg('assistant', 'Partial answer', { is_complete: false })] : [msg('user', 'old'), msg('assistant', 'older')], { is_last_message_complete: !partialStored }))),
      http.post(`${BASE}/chat`, ({ request }) => {
        request.signal.addEventListener('abort', () => { stopped = true; partialStored = true })
        return new HttpResponse(
          new ReadableStream({ start(c) { c.enqueue(enc.encode(`data: ${JSON.stringify({ content: 'Partial answer' })}\n\n`)) } }),
          { headers: { 'Content-Type': 'text/event-stream' } },
        )
      }),
    ])
    renderAt('/learnora/1')
    await screen.findByText('older')
    await type('Explain')
    await send()
    expect(await screen.findByText('Partial answer')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: /stop/i }))

    await waitFor(() => expect(stopped).toBe(true))
    expect(await screen.findByText('The last reply was cut short.')).toBeInTheDocument()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: /send/i })).toBeInTheDocument()
  })

  it('still shows the saved partial reply when the server only saves it a moment after the abort', async () => {
    let savedAt = Infinity
    const enc = new TextEncoder()
    base([
      http.get(`${BASE}/conversations/1`, () => {
        const saved = Date.now() >= savedAt
        return ok(conversation(1, saved ? [msg('user', 'old'), msg('assistant', 'older'), msg('user', 'Explain'), msg('assistant', 'Partial answer', { is_complete: false })] : [msg('user', 'old'), msg('assistant', 'older')], { is_last_message_complete: !saved }))
      }),
      http.post(`${BASE}/chat`, ({ request }) => {
        // the server notices the closed connection late, then writes the partial reply
        request.signal.addEventListener('abort', () => { savedAt = Date.now() + 700 })
        return new HttpResponse(
          new ReadableStream({ start(c) { c.enqueue(enc.encode(`data: ${JSON.stringify({ content: 'Partial answer' })}\n\n`)) } }),
          { headers: { 'Content-Type': 'text/event-stream' } },
        )
      }),
    ])
    renderAt('/learnora/1')
    await screen.findByText('older')
    await type('Explain')
    await send()
    expect(await screen.findByText('Partial answer')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: /stop/i }))
    // the streamed text stays on screen while we wait, then the stored copy and the Continue prompt appear
    expect(await screen.findByText('The last reply was cut short.', undefined, { timeout: 4000 })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Continue the reply' })).toBeInTheDocument()
    expect(screen.getAllByText('Partial answer')).toHaveLength(1)
  })

  it('continues a cut-short reply with is_continue', async () => {
    let form: FormData | undefined
    base([
      http.get(`${BASE}/conversations/1`, () => ok(conversation(1, [msg('user', 'Explain'), msg('assistant', 'Part one', { is_complete: false })], { is_last_message_complete: false }))),
      http.post(`${BASE}/chat`, async ({ request }) => { form = await request.formData(); return sse([{ content: ' and part two' }, { type: 'done', complete: true, can_continue: false }]) }),
    ])
    renderAt('/learnora/1')
    await userEvent.click(await screen.findByRole('button', { name: 'Continue the reply' }))
    await waitFor(() => expect(form).toBeDefined())
    expect(form!.get('is_continue')).toBe('true')
    expect(form!.get('conversation_id')).toBe('1')
  })
})

describe('failures', () => {
  afterEach(() => vi.restoreAllMocks())
  const existing = () => http.get(`${BASE}/conversations/1`, () => ok(conversation(1, [msg('user', 'hi'), msg('assistant', 'hello')])))

  it('explains a busy conversation (409) and lets the person try again', async () => {
    let calls = 0
    base([
      existing(),
      http.post(`${BASE}/chat`, () => {
        calls += 1
        return calls === 1
          ? HttpResponse.json({ status: 'error', code: 'turn_in_progress', message: 'A reply is already being generated for this conversation. Please wait for it to finish.' }, { status: 409 })
          : sse([{ content: 'Now it works' }, { type: 'done', complete: true, can_continue: false }])
      }),
    ])
    renderAt('/learnora/1')
    await screen.findByText('hello')
    await type('again')
    await send()
    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent(/already being written/i)
    await userEvent.click(within(alert).getByRole('button', { name: /try again/i }))
    await waitFor(() => expect(calls).toBe(2))
    await waitFor(() => expect(screen.queryByRole('alert')).not.toBeInTheDocument())
  })

  it('words a 503 from the AI provider clearly and allows a retry', async () => {
    base([existing(), http.post(`${BASE}/chat`, () => HttpResponse.json({ status: 'error', code: 'provider_unavailable', message: 'All AI providers are currently unavailable. Please try again later.', stats: { configured: false } }, { status: 503 }))])
    renderAt('/learnora/1')
    await screen.findByText('hello')
    await type('hi')
    await send()
    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent('The AI service is temporarily unavailable.')
    expect(within(alert).getByRole('button', { name: /try again/i })).toBeInTheDocument()
  })

  it('shows the daily limit message without offering a retry', async () => {
    base([existing(), http.post(`${BASE}/chat`, () => HttpResponse.json({ status: 'error', code: 'daily_limit_reached', message: 'Daily limit reached (50 messages). Try again tomorrow.' }, { status: 429 }))])
    renderAt('/learnora/1')
    await screen.findByText('hello')
    await type('one more')
    await send()
    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent('Daily limit reached (50 messages). Try again tomorrow.')
    expect(within(alert).queryByRole('button', { name: /try again/i })).not.toBeInTheDocument()
  })

  it('disables the composer when no messages are left today', async () => {
    server.use(http.get(`${BASE}/conversation/list`, () => ok([], { count: 0 })), http.get(`${BASE}/stats`, () => ok(quota(0))), existing())
    renderAt('/learnora/1')
    expect(await screen.findByPlaceholderText('You’ve used all of today’s messages.')).toBeDisabled()
    expect(screen.getByText('0 of 50 messages left today')).toBeInTheDocument()
  })

  it('retries a failed reply with the same message and files', async () => {
    base([existing()])
    const bodies = fakeStream(
      [{ type: 'start' }, { error: 'The AI service is busy right now. Please try again shortly.', code: 'provider_busy' }, { type: 'done', complete: false, can_continue: false, code: 'provider_busy' }],
      [{ content: 'Here you go' }, { type: 'done', complete: true, can_continue: false }],
    )
    renderAt('/learnora/1')
    await screen.findByText('hello')
    await userEvent.upload(screen.getByLabelText('Attach files'), new File(['data'], 'data.csv'), { applyAccept: false })
    await type('analyse this')
    await send()
    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent('The AI service is busy right now. Please try again shortly.')
    await userEvent.click(within(alert).getByRole('button', { name: /try again/i }))
    await waitFor(() => expect(bodies).toHaveLength(2))
    const summary = (f: FormData) => ({ message: f.get('message'), file: (f.get('file_0') as File | null)?.name })
    expect(summary(bodies[1]!)).toEqual(summary(bodies[0]!))
    expect(summary(bodies[0]!)).toEqual({ message: 'analyse this', file: 'data.csv' })
  })

  it('does not offer a retry when part of the reply already arrived', async () => {
    base([existing(), http.post(`${BASE}/chat`, () => sse([{ content: 'Half an answ' }, { error: 'Something went wrong on our end. Please try again.', code: 'internal_error' }, { type: 'done', complete: false, can_continue: false, code: 'internal_error' }]))])
    renderAt('/learnora/1')
    await screen.findByText('hello')
    await type('go')
    await send()
    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent('Something went wrong on our end.')
    expect(within(alert).queryByRole('button', { name: /try again/i })).not.toBeInTheDocument()
  })

  it('says so when the conversation does not exist', async () => {
    base([http.get(`${BASE}/conversations/99`, () => HttpResponse.json({ status: 'error', message: 'Conversation not found' }, { status: 404 }))])
    renderAt('/learnora/99')
    expect(await screen.findByText('Conversation not found')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Start a new chat' })).toHaveAttribute('href', '/learnora?new')
  })
})

describe('history', () => {
  it('renders text and code, attachments, and loads earlier messages with the oldest timestamp', async () => {
    const befores: (string | null)[] = []
    base([
      http.get(`${BASE}/conversations/1`, ({ request }) => {
        const before = new URL(request.url).searchParams.get('before')
        befores.push(before)
        return before
          ? ok(conversation(1, [msg('user', 'Very first question', { timestamp: '2026-12-17T09:00:00' })]))
          : ok(conversation(1, [
              msg('user', 'Show me code', { timestamp: '2026-12-18T10:00:00', attachments: [{ filename: 'a.png', url: 'https://cdn.example/a.png', size: 1, mime_type: 'image/png', type: 'image' }] }),
              msg('assistant', 'Sure:\n```python\nprint("hi")\n```\nDone.', { timestamp: '2026-12-18T10:01:00' }),
            ], { pagination: { page: 1, per_page: 50, total_messages: 3, has_more: true } }))
      }),
    ])
    renderAt('/learnora/1')

    expect(await screen.findByText('print("hi")')).toBeInTheDocument()
    expect(screen.getByRole('img', { name: 'a.png' })).toHaveAttribute('src', 'https://cdn.example/a.png')
    await userEvent.click(screen.getByRole('button', { name: 'Load earlier messages' }))
    expect(await screen.findByText('Very first question')).toBeInTheDocument()
    expect(befores).toEqual([null, '2026-12-18T10:00:00'])
  })

  it('shows markup in a reply as text, never as HTML', async () => {
    base([http.get(`${BASE}/conversations/1`, () => ok(conversation(1, [msg('user', 'x'), msg('assistant', '<img src=x onerror=alert(1)> <b>bold</b>')])))])
    const { container } = renderAt('/learnora/1')
    expect(await screen.findByText(/<img src=x onerror=alert\(1\)>/)).toBeInTheDocument()
    expect(container.querySelector('img[src="x"]')).toBeNull()
    expect(container.querySelector('b')).toBeNull()
  })
})

describe('conversation actions', () => {
  const open = async () => {
    await userEvent.click(await screen.findByRole('button', { name: 'Conversation actions' }))
  }
  const thread = () => http.get(`${BASE}/conversations/1`, () => ok(conversation(1, [msg('user', 'hi'), msg('assistant', 'hello')])))

  it('renames', async () => {
    let body: unknown
    base([thread(), http.put(`${BASE}/conversation/1/title`, async ({ request }) => { body = await request.json(); return ok({ conversation_id: 1, title: 'Linear algebra' }) })])
    renderAt('/learnora/1')
    await open()
    await userEvent.click(await screen.findByRole('menuitem', { name: /rename/i }))
    const dialog = await screen.findByRole('dialog', { name: 'Rename conversation' })
    const input = within(dialog).getByLabelText('Title')
    await userEvent.clear(input)
    await userEvent.type(input, 'Linear algebra')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(body).toEqual({ title: 'Linear algebra' }))
  })

  it('clears history only after confirmation', async () => {
    let cleared = false
    base([thread(), http.post(`${BASE}/conversation/1/clear`, () => ((cleared = true), ok({})))])
    renderAt('/learnora/1')
    await open()
    await userEvent.click(await screen.findByRole('menuitem', { name: /clear history/i }))
    const confirm = await screen.findByRole('alertdialog')
    expect(cleared).toBe(false)
    await userEvent.click(within(confirm).getByRole('button', { name: 'Clear history' }))
    await waitFor(() => expect(cleared).toBe(true))
  })

  it('deletes after confirmation and returns to the list', async () => {
    let deleted = false
    base([thread(), http.delete(`${BASE}/conversation/1`, () => ((deleted = true), ok({})))])
    renderAt('/learnora/1')
    await open()
    await userEvent.click(await screen.findByRole('menuitem', { name: /delete conversation/i }))
    const confirm = await screen.findByRole('alertdialog')
    await userEvent.click(within(confirm).getByRole('button', { name: 'Delete' }))
    await waitFor(() => expect(deleted).toBe(true))
    expect(await screen.findByText('Ask Learnora anything')).toBeInTheDocument()
  })

  it('regenerates the title', async () => {
    let body: unknown
    base([thread(), http.post(`${BASE}/chat/reset-title`, async ({ request }) => { body = await request.json(); return ok({ conversation_id: 1, title: 'New title' }) })])
    renderAt('/learnora/1')
    await open()
    await userEvent.click(await screen.findByRole('menuitem', { name: /regenerate title/i }))
    await waitFor(() => expect(body).toEqual({ conversation_id: 1 }))
  })
})

describe('conversation list', () => {
  it('sends New chat to an address that shows the composer on a phone', async () => {
    base()
    renderAt('/learnora')
    expect(await screen.findByRole('link', { name: 'New chat' })).toHaveAttribute('href', '/learnora?new')
  })

  it('links to each conversation and marks unfinished replies', async () => {
    server.use(
      http.get(`${BASE}/conversation/list`, () => ok([
        { conversation_id: 1, title: 'Eigenvalues', total_messages: 2, tokens_used: 1, is_last_message_complete: true, last_message_at: '2026-12-18T10:01:00', created_at: null },
        { conversation_id: 2, title: null, total_messages: 2, tokens_used: 1, is_last_message_complete: false, last_message_at: '2026-12-18T10:01:00', created_at: null },
      ], { count: 2 })),
      http.get(`${BASE}/stats`, () => ok(quota())),
    )
    renderAt('/learnora')
    expect(await screen.findByRole('link', { name: /Eigenvalues/ })).toHaveAttribute('href', '/learnora/1')
    const second = screen.getByRole('link', { name: /New conversation/ })
    expect(second).toHaveAttribute('href', '/learnora/2')
    expect(second).toHaveTextContent('unfinished reply')
  })
})
