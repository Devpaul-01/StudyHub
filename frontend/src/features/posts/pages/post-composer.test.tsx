import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse } from 'msw'
import { renderWithProviders } from '@/test/render'
import { API, server } from '@/test/server'
import type { PostDetail } from '../types'
import { EditPostPage, NewPostPage } from './post-composer'

const DRAFT_KEY = 'studyhub:post-draft'
beforeEach(() => localStorage.removeItem(DRAFT_KEY))

function mountNew() {
  return renderWithProviders(<NewPostPage />, { route: '/posts/new', path: '/posts/new' })
}

const sse = (...events: unknown[]) => events.map((e) => `data: ${JSON.stringify(e)}\n\n`).join('')

describe('NewPostPage', () => {
  it('refines the unsaved draft with AI, shows it beside the original, and only fills the form when asked', async () => {
    let body: Record<string, unknown> = {}
    let created = false
    server.use(
      http.post(`${API}/student/posts/refine-draft`, async ({ request }) => {
        body = (await request.json()) as Record<string, unknown>
        return new HttpResponse(sse({ type: 'start' }, { content: '{' }, { type: 'done', success: true, refined: { title: 'How do limits work?', content: 'I am stuck on epsilon-delta proofs.' } }), { headers: { 'Content-Type': 'text/event-stream' } })
      }),
      http.post(`${API}/student/posts/create`, () => ((created = true), HttpResponse.json({ status: 'success', data: {} }))),
    )
    const user = userEvent.setup()
    mountNew()
    const refineButton = screen.getByRole('button', { name: /Refine with AI/ })
    expect(refineButton).toBeDisabled() // nothing typed yet
    await user.type(screen.getByLabelText(/Title/), 'how do limits wrk')
    await user.type(screen.getByLabelText('Details'), 'i am stuck on epsilon-delta')
    await user.click(refineButton)
    await user.type(screen.getByLabelText('What should change? (optional)'), 'keep it short')
    await user.click(screen.getByRole('button', { name: 'Refine' }))

    expect(await screen.findByRole('region', { name: 'Learnora’s version' })).toBeInTheDocument()
    expect(body).toEqual({ title: 'how do limits wrk', text_content: 'i am stuck on epsilon-delta', instructions: 'keep it short' })
    expect(screen.getByLabelText(/Title/)).toHaveValue('how do limits wrk') // not changed yet

    await user.click(screen.getByRole('button', { name: 'Use this version' }))
    await waitFor(() => expect(screen.getByLabelText(/Title/)).toHaveValue('How do limits work?'))
    expect(screen.getByLabelText('Details')).toHaveValue('I am stuck on epsilon-delta proofs.')
    expect(created).toBe(false) // using a rewrite never posts
  })

  it('creates a post with the fields the server expects, then opens it', async () => {
    let body: Record<string, unknown> = {}
    let key: string | null = null
    server.use(
      http.post(`${API}/student/posts/create`, async ({ request }) => {
        body = (await request.json()) as Record<string, unknown>
        key = request.headers.get('Idempotency-Key')
        return HttpResponse.json({ status: 'success', data: { post: { id: 41 }, mentioned_users: [] } }, { status: 201 })
      }),
    )
    const user = userEvent.setup()
    const { router } = mountNew()
    await user.type(screen.getByLabelText(/Title/), '  How do limits work?  ')
    await user.type(screen.getByLabelText('Details'), 'I am stuck on epsilon-delta.')
    await user.type(screen.getByPlaceholderText('Add a tag and press Enter'), '#Calculus{Enter}Limits,')
    await user.click(screen.getByRole('button', { name: 'Post' }))

    await waitFor(() => expect(router.state.location.pathname).toBe('/posts/41'))
    expect(body).toEqual({ title: 'How do limits work?', text_content: 'I am stuck on epsilon-delta.', post_type: 'question', tags: ['calculus', 'limits'], resources: [], thread_enabled: false })
    expect(key).toMatch(/\S{8,}/)
    expect(localStorage.getItem(DRAFT_KEY)).toBeNull()
  })

  it('will not send a post without a title', async () => {
    let called = false
    server.use(http.post(`${API}/student/posts/create`, () => ((called = true), HttpResponse.json({ status: 'success' }))))
    const user = userEvent.setup()
    mountNew()
    await user.click(screen.getByRole('button', { name: 'Post' }))
    expect(await screen.findByText('Add a title')).toBeInTheDocument()
    expect(called).toBe(false)
  })

  it('shows the server’s reason and keeps what was typed', async () => {
    server.use(http.post(`${API}/student/posts/create`, () => HttpResponse.json({ status: 'error', message: 'Rate limit exceeded: too many posts' }, { status: 429 })))
    const user = userEvent.setup()
    mountNew()
    await user.type(screen.getByLabelText(/Title/), 'Hello')
    await user.click(screen.getByRole('button', { name: 'Post' }))
    expect(await screen.findByRole('alert')).toHaveTextContent(/too many posts|slow down|rate/i)
    expect(screen.getByLabelText(/Title/)).toHaveValue('Hello')
  })

  it('keeps tags unique, capped at five and removable', async () => {
    const user = userEvent.setup()
    mountNew()
    const box = screen.getByPlaceholderText('Add a tag and press Enter')
    await user.type(box, 'a1{Enter}A1{Enter}b2{Enter}c3{Enter}d4{Enter}e5{Enter}')
    const chosen = screen.getByRole('list', { name: 'Chosen tags' })
    expect(chosen.querySelectorAll('li')).toHaveLength(5)
    expect(screen.getByPlaceholderText('You can add up to 5 tags')).toBeDisabled()
    await user.click(screen.getByRole('button', { name: 'Remove tag c3' }))
    expect(chosen.querySelectorAll('li')).toHaveLength(4)
  })

  it('saves a draft as you type and offers it back, and discarding clears it', async () => {
    const user = userEvent.setup()
    const first = mountNew()
    await user.type(screen.getByLabelText(/Title/), 'Unfinished thought')
    await waitFor(() => expect(JSON.parse(localStorage.getItem(DRAFT_KEY) ?? '{}').title).toBe('Unfinished thought'), { timeout: 3000 })
    first.unmount()

    mountNew()
    expect(screen.getByLabelText(/Title/)).toHaveValue('Unfinished thought')
    await user.click(screen.getByRole('button', { name: 'Discard draft' }))
    expect(screen.getByLabelText(/Title/)).toHaveValue('')
    expect(localStorage.getItem(DRAFT_KEY)).toBeNull()
  })

  it('uploads a file and sends it with the post', async () => {
    let body: { resources?: unknown[] } = {}
    server.use(
      http.post(`${API}/student/posts/resource/upload`, () => HttpResponse.json({ status: 'success', data: { url: 'https://res.cloudinary.com/x/notes.pdf', type: 'document', filename: 'notes.pdf' } })),
      http.post(`${API}/student/posts/create`, async ({ request }) => {
        body = (await request.json()) as typeof body
        return HttpResponse.json({ status: 'success', data: { post: { id: 42 } } }, { status: 201 })
      }),
    )
    const user = userEvent.setup()
    mountNew()
    await user.type(screen.getByLabelText(/Title/), 'With a file')
    await user.upload(screen.getByLabelText('Choose files'), new File(['pdf'], 'notes.pdf', { type: 'application/pdf' }))
    expect(await screen.findByText('notes.pdf')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Post' }))
    await waitFor(() => expect(body.resources).toEqual([{ url: 'https://res.cloudinary.com/x/notes.pdf', type: 'document', filename: 'notes.pdf' }]))
  })

  it('shows a failed upload, lets you dismiss it, and does not attach anything', async () => {
    server.use(http.post(`${API}/student/posts/resource/upload`, () => HttpResponse.json({ status: 'error', message: 'File type not allowed' }, { status: 400 })))
    const user = userEvent.setup()
    mountNew()
    await user.upload(screen.getByLabelText('Choose files'), new File(['x'], 'bad.exe'))
    expect(await screen.findByText('File type not allowed')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Dismiss' }))
    expect(screen.queryByText('bad.exe')).not.toBeInTheDocument()
  })
})

function detail(canEdit = true): PostDetail {
  return {
    post: { id: 9, title: 'Old title', text_content: 'Old body', post_type: 'question', department: 'Math', tags: ['old'], resources: [], thread_enabled: false, is_solved: false, is_pinned: false, is_locked: false, posted_at: '2026-12-01T10:00:00', edited_at: null, solved_at: null },
    stats: { reactions_count: 0, comments_count: 0, views: 0, bookmark_count: 0, reactions: {} },
    author: { id: 7, username: 'bob99', name: 'Bob', avatar: null, department: 'Math' },
    user_interaction: { reaction: null, bookmarked: false, following: false, is_author: canEdit },
    permissions: { can_edit: canEdit, can_delete: canEdit, can_mark_solved: false, can_comment: true, connection_with_author: 'none' },
  }
}

describe('EditPostPage', () => {
  const mountEdit = () => renderWithProviders(<EditPostPage />, { route: '/posts/9/edit', path: '/posts/:postId/edit' })

  it('starts from the saved post, locks the type, and sends only editable fields', async () => {
    server.use(http.get(`${API}/student/posts/9`, () => HttpResponse.json({ status: 'success', data: detail() })))
    let body: Record<string, unknown> = {}
    server.use(
      http.patch(`${API}/student/posts/9/edit`, async ({ request }) => {
        body = (await request.json()) as Record<string, unknown>
        return HttpResponse.json({ status: 'success', data: { changes: ['title'] } })
      }),
    )
    const user = userEvent.setup()
    const { router } = mountEdit()
    const title = await screen.findByLabelText(/Title/)
    expect(title).toHaveValue('Old title')
    expect(screen.getByRole('combobox')).toBeDisabled()
    await user.clear(title)
    await user.type(title, 'New title')
    await user.click(screen.getByRole('button', { name: 'Save changes' }))
    await waitFor(() => expect(router.state.location.pathname).toBe('/posts/9'))
    expect(body).toEqual({ title: 'New title', text_content: 'Old body', tags: ['old'], resources: [] })
    // Editing never touches the new-post draft.
    expect(localStorage.getItem(DRAFT_KEY)).toBeNull()
  })

  it('tells someone who is not the author that they cannot edit', async () => {
    server.use(http.get(`${API}/student/posts/9`, () => HttpResponse.json({ status: 'success', data: detail(false) })))
    mountEdit()
    expect(await screen.findByText('You can’t edit this post')).toBeInTheDocument()
    expect(screen.queryByLabelText(/Title/)).not.toBeInTheDocument()
  })
})
