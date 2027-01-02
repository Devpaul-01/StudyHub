import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse } from 'msw'
import { renderWithProviders } from '@/test/render'
import { API, server } from '@/test/server'
import type { PostDetail } from '../types'
import { PostDetailPage } from './post-detail'

function detail(over: { post?: Partial<PostDetail['post']>; permissions?: Partial<PostDetail['permissions']>; mine?: Partial<PostDetail['user_interaction']> } = {}): PostDetail {
  return {
    post: {
      id: 9,
      title: 'How do limits work?',
      text_content: 'See https://example.edu/notes and ask @bob99 about it.\n<script>alert(1)</script>',
      post_type: 'question',
      department: 'Mathematics',
      tags: ['calculus'],
      resources: [
        { url: 'https://res.cloudinary.com/x/notes.pdf', type: 'document', filename: 'notes.pdf' },
        { url: 'javascript:alert(1)', type: 'link', filename: 'evil' },
      ],
      thread_enabled: false,
      is_solved: false,
      is_pinned: false,
      is_locked: false,
      posted_at: '2026-12-01T10:00:00',
      edited_at: null,
      solved_at: null,
      ...over.post,
    },
    stats: { reactions_count: 2, comments_count: 1, views: 10, bookmark_count: 0, reactions: {} },
    author: { id: 7, username: 'bob99', name: 'Bob Lee', avatar: null, department: 'Mathematics' },
    user_interaction: { reaction: null, bookmarked: false, following: false, is_author: false, ...over.mine },
    permissions: { can_edit: false, can_delete: false, can_mark_solved: false, can_comment: true, connection_with_author: 'none', ...over.permissions },
  }
}

const comment = (id: number, over: Record<string, unknown> = {}) => ({
  id,
  text_content: `Comment ${id}`,
  post_id: 9,
  parent_id: null,
  likes_count: 1,
  replies_count: 0,
  helpful_count: 0,
  resources: [],
  is_solution: false,
  is_deleted: false,
  post_is_solved: false,
  is_author: false,
  depth_level: 0,
  is_you: false,
  posted_at: '2026-12-01T11:00:00',
  can_reply: true,
  author: { id: 8, name: 'Cara Nwosu', username: 'cara', avatar: null },
  user_interactions: { has_liked: false, has_marked_helpful: false, is_author: false },
  replies: [],
  ...over,
})

function serve(d: PostDetail, comments: unknown[] = [comment(1)]) {
  const calls = { views: 0 }
  server.use(
    http.get(`${API}/student/posts/9`, () => HttpResponse.json({ status: 'success', data: d })),
    http.get(`${API}/student/posts/9/comments`, () => HttpResponse.json({ status: 'success', data: { comments, pagination: { page: 1, per_page: 50, total: comments.length, has_more: false } } })),
    http.post(`${API}/student/posts/9/view`, () => {
      calls.views += 1
      return HttpResponse.json({ status: 'success' })
    }),
  )
  return calls
}

const mount = () => renderWithProviders(<PostDetailPage />, { route: '/posts/9', path: '/posts/:postId' })

describe('PostDetailPage', () => {
  it('shows the post as text, links only safe things, and counts one view', async () => {
    const calls = serve(detail())
    mount()
    expect(await screen.findByRole('heading', { level: 1, name: 'How do limits work?' })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'https://example.edu/notes' })).toHaveAttribute('rel', expect.stringContaining('noopener'))
    expect(screen.getByRole('link', { name: '@bob99' })).toHaveAttribute('href', '/u/bob99')
    // Markup in a body is text, not HTML.
    expect(screen.getByText(/<script>alert\(1\)<\/script>/)).toBeInTheDocument()
    expect(document.querySelector('script')).toBeNull()
    expect(screen.getByRole('link', { name: 'notes.pdf' })).toHaveAttribute('href', 'https://res.cloudinary.com/x/notes.pdf')
    expect(screen.queryByRole('link', { name: 'evil' })).not.toBeInTheDocument()
    expect(screen.getByRole('link', { name: '#calculus' })).toHaveAttribute('href', '/tags/calculus')
    await waitFor(() => expect(calls.views).toBe(1))
  })

  it('links to the study thread started from the post', async () => {
    serve({ ...detail(), thread: { id: 4, is_member: false } })
    mount()
    expect(await screen.findByRole('link', { name: 'View study thread' })).toHaveAttribute('href', '/threads/4')
  })

  it('shows an error state for a post that does not exist', async () => {
    server.use(http.get(`${API}/student/posts/9`, () => HttpResponse.json({ status: 'error', message: 'Post not found' }, { status: 404 })))
    mount()
    expect(await screen.findByRole('heading', { name: /not found|couldn’t find|doesn’t exist/i })).toBeInTheDocument()
  })

  it('shows comments with their replies and reads the likes from every payload shape', async () => {
    serve(detail(), [comment(1, { user_interactions: { has_liked: true, has_marked_helpful: false, is_author: false }, replies: [comment(2, { parent_id: 1, depth_level: 1, can_reply: false, author: { id: 7, name: 'Bob Lee', username: 'bob99', avatar: null }, is_author: true })] })])
    mount()
    const first = await screen.findByRole('article', { name: 'Comment by Cara Nwosu' })
    expect(within(first).getByRole('button', { name: /^Unlike comment/ })).toHaveAttribute('aria-pressed', 'true')
    const replies = screen.getByRole('list', { name: 'Replies to Cara Nwosu' })
    expect(within(replies).getByText('Comment 2')).toBeInTheDocument()
    expect(within(replies).getByText('Author')).toBeInTheDocument()
    // A reply cannot be replied to.
    expect(within(replies).queryByRole('button', { name: 'Reply' })).not.toBeInTheDocument()
  })

  it('posts a comment once with an idempotency key and refreshes the thread', async () => {
    serve(detail())
    let body: unknown
    let key: string | null = null
    let listCalls = 0
    server.use(
      http.get(`${API}/student/posts/9/comments`, () => {
        listCalls += 1
        const comments = listCalls === 1 ? [comment(1)] : [comment(1), comment(5, { text_content: 'Fresh one', is_you: true })]
        return HttpResponse.json({ status: 'success', data: { comments, pagination: { page: 1, total: comments.length, has_more: false } } })
      }),
      http.post(`${API}/student/comments/create`, async ({ request }) => {
        body = await request.json()
        key = request.headers.get('Idempotency-Key')
        return HttpResponse.json({ status: 'success', data: { comment: { ...comment(5), comments_count: 2, user_interactions: { liked: false, is_author: true } } } }, { status: 201 })
      }),
    )
    const user = userEvent.setup()
    mount()
    await screen.findByText('Comment 1')
    await user.type(screen.getByRole('textbox', { name: 'Add a comment' }), '  Fresh one ')
    await user.click(screen.getByRole('button', { name: 'Comment' }))
    expect(await screen.findByText('Fresh one')).toBeInTheDocument()
    expect(body).toEqual({ post_id: 9, text_content: 'Fresh one' })
    expect(key).toMatch(/\S{8,}/)
    // The count in the heading follows the server's number.
    expect(screen.getByRole('heading', { name: '2 comments' })).toBeInTheDocument()
    expect(screen.getByRole('textbox', { name: 'Add a comment' })).toHaveValue('')
  })

  it('attaches a file to a comment, waits for the upload, and sends it with the comment', async () => {
    serve(detail())
    let body: Record<string, unknown> = {}
    let finishUpload: () => void = () => undefined
    const gate = new Promise<void>((resolve) => (finishUpload = resolve))
    server.use(
      http.post(`${API}/student/posts/resource/upload`, async () => {
        await gate
        return HttpResponse.json({ status: 'success', data: { url: 'https://res.cloudinary.com/x/work.pdf', type: 'document', filename: 'work.pdf' } })
      }),
      http.post(`${API}/student/comments/create`, async ({ request }) => {
        body = (await request.json()) as Record<string, unknown>
        return HttpResponse.json({ status: 'success', data: { comment: { ...comment(5), comments_count: 2 } } }, { status: 201 })
      }),
    )
    const user = userEvent.setup()
    mount()
    await screen.findByText('Comment 1')
    await user.type(screen.getByRole('textbox', { name: 'Add a comment' }), 'See my working')
    await user.click(screen.getByRole('button', { name: 'Attach' }))
    await user.upload(screen.getByLabelText('Choose files'), new File(['pdf'], 'work.pdf', { type: 'application/pdf' }))
    // While the file is still going up the comment can't be sent without it.
    expect(screen.getByRole('button', { name: 'Comment' })).toBeDisabled()
    finishUpload()
    await waitFor(() => expect(screen.getByRole('list', { name: 'Attached files' }).textContent).toContain('work.pdf'), { timeout: 4000 })
    await user.click(screen.getByRole('button', { name: 'Comment' }))
    await waitFor(() => expect(body).toEqual({ post_id: 9, text_content: 'See my working', resources: [{ url: 'https://res.cloudinary.com/x/work.pdf', type: 'document', filename: 'work.pdf' }] }))
  })

  it('shows your comment’s files when editing and saves a removal', async () => {
    const file = { url: 'https://res.cloudinary.com/x/old.pdf', type: 'document', filename: 'old.pdf' }
    serve(detail(), [comment(1, { is_you: true, resources: [file] })])
    let body: Record<string, unknown> = {}
    server.use(
      http.patch(`${API}/student/comments/1`, async ({ request }) => {
        body = (await request.json()) as Record<string, unknown>
        return HttpResponse.json({ status: 'success', data: { edited_at: '2026-12-01T12:00:00', resources: [] } })
      }),
    )
    const user = userEvent.setup()
    mount()
    await screen.findByText('Comment 1')
    expect(screen.getByRole('link', { name: 'old.pdf' })).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Comment options' }))
    await user.click(await screen.findByRole('menuitem', { name: 'Edit' }))
    await user.click(screen.getByRole('button', { name: 'Remove old.pdf' }))
    await user.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(body).toEqual({ text_content: 'Comment 1', resources: [] }))
    await waitFor(() => expect(screen.queryByRole('link', { name: 'old.pdf' })).not.toBeInTheDocument())
  })

  it('keeps what you typed when the server refuses the comment', async () => {
    serve(detail())
    server.use(http.post(`${API}/student/comments/create`, () => HttpResponse.json({ status: 'error', message: 'This post is locked' }, { status: 403 })))
    const user = userEvent.setup()
    mount()
    await screen.findByText('Comment 1')
    await user.type(screen.getByRole('textbox', { name: 'Add a comment' }), 'My answer')
    await user.click(screen.getByRole('button', { name: 'Comment' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('locked')
    expect(screen.getByRole('textbox', { name: 'Add a comment' })).toHaveValue('My answer')
  })

  it('replies to a top-level comment with its id as the parent', async () => {
    serve(detail())
    let body: unknown
    server.use(
      http.post(`${API}/student/comments/create`, async ({ request }) => {
        body = await request.json()
        return HttpResponse.json({ status: 'success', data: { comment: comment(6, { parent_id: 1, depth_level: 1 }) } }, { status: 201 })
      }),
    )
    const user = userEvent.setup()
    mount()
    const article = await screen.findByRole('article', { name: 'Comment by Cara Nwosu' })
    await user.click(within(article).getByRole('button', { name: 'Reply' }))
    await user.type(within(article).getByRole('textbox', { name: 'Reply to Cara Nwosu' }), 'Thanks')
    // Two buttons share the name now: the toggle in the footer and the form's submit (the last one).
    await user.click(within(article).getAllByRole('button', { name: 'Reply' }).at(-1)!)
    await waitFor(() => expect(body).toEqual({ post_id: 9, parent_id: 1, text_content: 'Thanks' }))
  })

  it('likes a comment instantly and settles on the server count; undoes it on failure', async () => {
    serve(detail())
    let fail = false
    server.use(
      http.post(`${API}/student/comments/1/like`, () => (fail ? HttpResponse.json({ status: 'error', message: 'no' }, { status: 500 }) : HttpResponse.json({ status: 'success', data: { liked: true, count: 4 } }))),
    )
    const user = userEvent.setup()
    mount()
    const article = await screen.findByRole('article', { name: 'Comment by Cara Nwosu' })
    await user.click(within(article).getByRole('button', { name: 'Like comment, 1 likes' }))
    await within(article).findByRole('button', { name: 'Unlike comment, 4 likes' })

    fail = true
    await user.click(within(article).getByRole('button', { name: 'Unlike comment, 4 likes' }))
    await waitFor(() => expect(within(article).getByRole('button', { name: 'Unlike comment, 4 likes' })).toHaveAttribute('aria-pressed', 'true'))
  })

  it('hides the helpful control on your own comment', async () => {
    serve(detail(), [comment(1, { is_you: true })])
    mount()
    const article = await screen.findByRole('article', { name: 'Comment by Cara Nwosu' })
    expect(within(article).queryByRole('button', { name: /helpful/i })).not.toBeInTheDocument()
    expect(within(article).getByRole('button', { name: 'Comment options' })).toBeInTheDocument()
  })

  it('lets the author accept an answer', async () => {
    serve(detail({ permissions: { can_mark_solved: true, can_edit: true, can_delete: true }, mine: { is_author: true } }))
    let body: unknown
    server.use(
      http.post(`${API}/student/posts/9/mark-solution`, async ({ request }) => {
        body = await request.json()
        return HttpResponse.json({ status: 'success', data: { solution_comment_id: 1 } })
      }),
    )
    const user = userEvent.setup()
    mount()
    const article = await screen.findByRole('article', { name: 'Comment by Cara Nwosu' })
    await user.click(within(article).getByRole('button', { name: 'Comment options' }))
    await user.click(await screen.findByRole('menuitem', { name: 'Mark as solution' }))
    await waitFor(() => expect(body).toEqual({ comment_id: 1 }))
  })

  it('offers report to a reader and sends the reason', async () => {
    serve(detail())
    let body: unknown
    server.use(
      http.post(`${API}/student/posts/9/report`, async ({ request }) => {
        body = await request.json()
        return HttpResponse.json({ status: 'success', message: 'Report submitted. Our team will review it.' })
      }),
    )
    const user = userEvent.setup()
    mount()
    await user.click(await screen.findByRole('button', { name: 'Post options' }))
    expect(screen.queryByRole('menuitem', { name: 'Delete' })).not.toBeInTheDocument()
    expect(screen.queryByRole('menuitem', { name: 'Edit' })).not.toBeInTheDocument()
    await user.click(await screen.findByRole('menuitem', { name: 'Report' }))
    await user.click(await screen.findByRole('button', { name: 'Submit report' }))
    await waitFor(() => expect(body).toEqual({ reason: 'spam' }))
  })

  it('offers edit and delete to the author, and delete asks first, then leaves for the feed', async () => {
    serve(detail({ permissions: { can_edit: true, can_delete: true }, mine: { is_author: true } }))
    let deleted = false
    server.use(http.delete(`${API}/student/posts/9`, () => ((deleted = true), HttpResponse.json({ status: 'success' }))))
    const user = userEvent.setup()
    const { router } = renderWithProviders(<PostDetailPage />, { route: '/posts/9', path: '/posts/:postId' })
    await user.click(await screen.findByRole('button', { name: 'Post options' }))
    expect(screen.queryByRole('menuitem', { name: 'Report' })).not.toBeInTheDocument()
    expect(screen.getByRole('menuitem', { name: 'Edit' })).toBeInTheDocument()
    await user.click(screen.getByRole('menuitem', { name: 'Delete' }))
    expect(deleted).toBe(false)
    await user.click(await screen.findByRole('button', { name: 'Delete post' }))
    await waitFor(() => expect(deleted).toBe(true))
    await waitFor(() => expect(router.state.location.pathname).toBe('/'))
  })

  it('treats "already following" as following', async () => {
    serve(detail())
    server.use(http.post(`${API}/student/posts/9/follow`, () => HttpResponse.json({ status: 'error', message: 'Already following this post' }, { status: 409 })))
    const user = userEvent.setup()
    mount()
    await user.click(await screen.findByRole('button', { name: 'Follow' }))
    expect(await screen.findByRole('button', { name: 'Following' })).toHaveAttribute('aria-pressed', 'true')
  })

  it('turns the comment box off on a locked post', async () => {
    serve(detail({ post: { is_locked: true } }))
    mount()
    expect(await screen.findByText('Comments are turned off for this post.')).toBeInTheDocument()
    expect(screen.queryByRole('textbox', { name: 'Add a comment' })).not.toBeInTheDocument()
  })
})
