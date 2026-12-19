import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse } from 'msw'
import { renderWithProviders } from '@/test/render'
import { API, server } from '@/test/server'
import { FeedPage } from './feed'

function post(id: number, over: Record<string, unknown> = {}) {
  return {
    id,
    title: `Post ${id}`,
    excerpt: `Body of ${id}`,
    post_type: 'question',
    tags: ['calculus'],
    reactions_count: 2,
    comments_count: 1,
    bookmark_count: 0,
    posted_at: '2026-12-01T10:00:00',
    author: { id: 7, username: 'bob', name: 'Bob Lee', avatar: null },
    user_interactions: { user_reacted: false, reaction_type: null, user_followed: false, requested_thread: null, is_thread_member: false, bookmarked: false, bookmark_folder_id: null },
    ...over,
  }
}

const feedUrl = `${API}/student/posts/feed`

describe('FeedPage', () => {
  it('lists posts and pages through the cursor', async () => {
    const seen: URL[] = []
    server.use(
      http.get(feedUrl, ({ request }) => {
        const url = new URL(request.url)
        seen.push(url)
        if (!url.searchParams.get('cursor')) return HttpResponse.json({ status: 'success', data: { posts: [post(1), post(2)], has_more: true, next_cursor: 'c2' } })
        return HttpResponse.json({ status: 'success', data: { posts: [post(3)], has_more: false, next_cursor: null } })
      }),
    )
    const user = userEvent.setup()
    renderWithProviders(<FeedPage />)
    expect(await screen.findByRole('link', { name: 'Post 1' })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Post 2' })).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Load more' }))
    expect(await screen.findByRole('link', { name: 'Post 3' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Load more' })).not.toBeInTheDocument()
    expect(seen.map((u) => u.searchParams.get('cursor'))).toEqual([null, 'c2'])
    expect(seen[0]!.searchParams.get('filter')).toBe('all')
    expect(seen[0]!.searchParams.get('limit')).toBe('20')
  })

  it('refetches with the chosen filter and shows its own empty copy', async () => {
    const filters: (string | null)[] = []
    server.use(
      http.get(feedUrl, ({ request }) => {
        const filter = new URL(request.url).searchParams.get('filter')
        filters.push(filter)
        return HttpResponse.json({ status: 'success', data: { posts: filter === 'all' ? [post(1)] : [], has_more: false, next_cursor: null } })
      }),
    )
    const user = userEvent.setup()
    renderWithProviders(<FeedPage />)
    await screen.findByRole('link', { name: 'Post 1' })

    await user.click(screen.getByRole('tab', { name: 'Unsolved' }))
    expect(await screen.findByText('Every question has an answer. Nice.')).toBeInTheDocument()
    expect(filters).toEqual(['all', 'unsolved'])
  })

  it('opens on the filter named in the URL', async () => {
    const filters: (string | null)[] = []
    server.use(
      http.get(feedUrl, ({ request }) => {
        const params = new URL(request.url).searchParams
        filters.push(`${params.get('filter')}/${params.get('post_type')}`)
        return HttpResponse.json({ status: 'success', data: { posts: [post(1)], has_more: false, next_cursor: null } })
      }),
    )
    renderWithProviders(<FeedPage />, { route: '/?filter=trending&type=resource' })
    await screen.findByRole('link', { name: 'Post 1' })
    expect(filters).toEqual(['trending/resource'])
    expect(screen.getByRole('tab', { name: 'Trending' })).toHaveAttribute('aria-selected', 'true')
  })

  it('ignores a filter value it does not know', async () => {
    const filters: (string | null)[] = []
    server.use(
      http.get(feedUrl, ({ request }) => {
        filters.push(new URL(request.url).searchParams.get('filter'))
        return HttpResponse.json({ status: 'success', data: { posts: [], has_more: false, next_cursor: null } })
      }),
    )
    renderWithProviders(<FeedPage />, { route: '/?filter=bogus' })
    await screen.findByText('Nothing here yet')
    expect(filters).toEqual(['all'])
  })

  it('shows an error with a retry that works', async () => {
    let calls = 0
    server.use(
      http.get(feedUrl, () => {
        calls += 1
        if (calls === 1) return HttpResponse.json({ status: 'error', message: 'nope' }, { status: 400 })
        return HttpResponse.json({ status: 'success', data: { posts: [post(1)], has_more: false, next_cursor: null } })
      }),
    )
    const user = userEvent.setup()
    renderWithProviders(<FeedPage />)
    await user.click(await screen.findByRole('button', { name: /try again|retry/i }))
    expect(await screen.findByRole('link', { name: 'Post 1' })).toBeInTheDocument()
  })

  it('likes a post at once and keeps the server count', async () => {
    let release!: () => void
    const gate = new Promise<void>((r) => (release = r))
    server.use(
      http.get(feedUrl, () => HttpResponse.json({ status: 'success', data: { posts: [post(1)], has_more: false, next_cursor: null } })),
      http.put(`${API}/student/posts/1/like`, async () => {
        await gate
        return HttpResponse.json({ status: 'success', data: { liked: true, count: 5, changed: true } })
      }),
    )
    const user = userEvent.setup()
    renderWithProviders(<FeedPage />)
    const card = (await screen.findByRole('link', { name: 'Post 1' })).closest('li') as HTMLElement
    await user.click(within(card).getByRole('button', { name: /^Like/ }))

    // Optimistic: pressed and +1 before the server has answered.
    const pressed = await within(card).findByRole('button', { name: 'Unlike, 3 likes' })
    expect(pressed).toHaveAttribute('aria-pressed', 'true')
    release()
    await waitFor(() => expect(within(card).getByRole('button', { name: 'Unlike, 5 likes' })).toBeInTheDocument())
  })

  it('puts the like back when the server refuses', async () => {
    server.use(
      http.get(feedUrl, () => HttpResponse.json({ status: 'success', data: { posts: [post(1)], has_more: false, next_cursor: null } })),
      http.put(`${API}/student/posts/1/like`, () => HttpResponse.json({ status: 'error', message: 'Cannot like' }, { status: 403 })),
    )
    const user = userEvent.setup()
    renderWithProviders(<FeedPage />)
    const card = (await screen.findByRole('link', { name: 'Post 1' })).closest('li') as HTMLElement
    await user.click(within(card).getByRole('button', { name: /^Like/ }))
    await waitFor(() => expect(within(card).getByRole('button', { name: 'Like, 2 likes' })).toHaveAttribute('aria-pressed', 'false'))
  })

  it('bookmarks and un-bookmarks with the right verbs', async () => {
    const verbs: string[] = []
    server.use(
      http.get(feedUrl, () => HttpResponse.json({ status: 'success', data: { posts: [post(1)], has_more: false, next_cursor: null } })),
      http.put(`${API}/student/posts/1/bookmark`, () => {
        verbs.push('PUT')
        return HttpResponse.json({ status: 'success', data: { post_id: 1, bookmarked: true, already: false, bookmark_count: 1 } })
      }),
      http.delete(`${API}/student/posts/1/bookmark`, () => {
        verbs.push('DELETE')
        return HttpResponse.json({ status: 'success', data: { post_id: 1, bookmarked: false, bookmark_count: 0 } })
      }),
    )
    const user = userEvent.setup()
    renderWithProviders(<FeedPage />)
    const card = (await screen.findByRole('link', { name: 'Post 1' })).closest('li') as HTMLElement
    await user.click(within(card).getByRole('button', { name: 'Bookmark' }))
    await user.click(await within(card).findByRole('button', { name: 'Remove bookmark' }))
    await waitFor(() => expect(within(card).getByRole('button', { name: 'Bookmark' })).toHaveAttribute('aria-pressed', 'false'))
    expect(verbs).toEqual(['PUT', 'DELETE'])
  })
})
