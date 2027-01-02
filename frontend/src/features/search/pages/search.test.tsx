import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse } from 'msw'
import { renderWithProviders } from '@/test/render'
import { API, server } from '@/test/server'
import { SearchPage } from './search'

const U = `${API}/student/search/unified`
const ok = (data: unknown) => HttpResponse.json({ status: 'success', data })
const pg = (total: number, page = 1) => ({ page, per_page: 20, total, pages: Math.ceil(total / 20), has_next: false, has_prev: false })

const post = (id: number) => ({ id, title: `Result post ${id}`, excerpt: 'x', post_type: 'question', department: 'CS', tags: [], reactions_count: 1, comments_count: 0, is_solved: false, posted_at: '2026-12-01T10:00:00', author: { id: 1, username: 'bob', name: 'Bob', avatar: null } })
const person = (id: number) => ({ id, username: `u${id}`, name: `Person ${id}`, avatar: null, bio: null, department: 'CS', class_level: '200 Level', reputation: 3, reputation_level: 'Beginner', skills: [], connection_status: 'none' })
const thread = (id: number) => ({ id, title: `Thread ${id}`, description: null, avatar: null, department: 'CS', tags: [], is_open: true, member_count: 2, max_members: 10, has_space: true, is_member: false })

function homeMocks(over: { history?: string[] } = {}) {
  server.use(
    http.get(`${API}/student/search/history`, () => ok({ recent_searches: over.history ?? [] })),
    http.get(`${API}/student/search/posts/trending`, () => ok({ trending_posts: [] })),
    http.get(`${API}/student/search/users/top-contributors`, () => ok({ top_contributors: [] })),
    http.get(`${API}/student/search/discovery/for-you`, () => ok({ recommended_posts: [], recommended_threads: [], recommended_users: [] })),
    http.post(`${API}/student/search/history`, () => HttpResponse.json({ status: 'success' })),
    http.get(`${API}/student/search/suggestions`, () => ok({ suggestions: [] })),
  )
}

const mount = (route = '/search') => renderWithProviders(<SearchPage />, { route, path: '/search' })

describe('SearchPage', () => {
  it('shows recent searches before you type, runs one, and the server is never asked for a short query', async () => {
    homeMocks({ history: ['graphs'] })
    const asked: string[] = []
    server.use(http.get(U, ({ request }) => (asked.push(new URL(request.url).searchParams.get('q') ?? ''), ok({ all: { posts: [post(1)], users: [], threads: [] }, counts: { posts: 1, users: 0, threads: 0, total: 1 } }))))
    const user = userEvent.setup()
    mount()
    expect(screen.getByRole('button', { name: 'Search' })).toBeDisabled()
    await user.type(screen.getByRole('searchbox', { name: 'Search' }), 'g')
    expect(screen.getByRole('button', { name: 'Search' })).toBeDisabled()

    await user.click(await screen.findByRole('button', { name: 'graphs' }))
    expect(await screen.findByRole('link', { name: 'Result post 1' })).toBeInTheDocument()
    expect(asked).toEqual(['graphs'])
    expect(screen.getByRole('searchbox', { name: 'Search' })).toHaveValue('graphs')
  })

  it('hides the browser’s own clear button, so there is only one', () => {
    mount('/search?q=limits')
    expect(screen.getByRole('searchbox', { name: 'Search' }).className).toContain('[&::-webkit-search-cancel-button]:appearance-none')
  })

  it('saves what you searched and shows grouped Top results with a link to the full list', async () => {
    homeMocks()
    let saved: unknown
    server.use(
      http.post(`${API}/student/search/history`, async ({ request }) => ((saved = await request.json()), HttpResponse.json({ status: 'success' }))),
      http.get(U, ({ request }) => {
        const type = new URL(request.url).searchParams.get('type')
        if (type === 'all') return ok({ all: { posts: [post(1)], users: [person(2)], threads: [thread(3)] }, counts: { posts: 9, users: 1, threads: 1, total: 11 } })
        return ok({ posts: [post(1)], pagination: pg(9) })
      }),
    )
    const user = userEvent.setup()
    mount()
    await user.type(screen.getByRole('searchbox', { name: 'Search' }), 'pro')
    await user.click(screen.getByRole('button', { name: 'Search' }))
    expect(await screen.findByRole('link', { name: 'Result post 1' })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: /Person 2/ })).toHaveAttribute('href', '/u/u2')
    expect(screen.getByRole('link', { name: /Thread 3/ })).toHaveAttribute('href', '/threads/3')
    await waitFor(() => expect(saved).toEqual({ query: 'pro' }))

    await user.click(screen.getByRole('button', { name: 'See all 9' }))
    expect(await screen.findByRole('list', { name: 'Post results' })).toBeInTheDocument()
    expect(screen.getByRole('tab', { name: 'Posts' })).toHaveAttribute('aria-selected', 'true')
  })

  it('sends post filters as the server names them', async () => {
    homeMocks()
    const seen: URLSearchParams[] = []
    server.use(http.get(U, ({ request }) => (seen.push(new URL(request.url).searchParams), ok({ posts: [post(1)], pagination: pg(1) }))))
    renderWithProviders(<SearchPage />, { route: '/search?q=limits&tab=posts&type=question&solved=unsolved&sort=popular&page=1', path: '/search' })
    await screen.findByRole('link', { name: 'Result post 1' })
    const p = seen[0]!
    expect(Object.fromEntries(p)).toMatchObject({ q: 'limits', type: 'posts', post_type: 'question', solved: 'false', sort: 'popular', page: '1', per_page: '20' })
  })

  it('searches people with department and level filters, and pages', async () => {
    homeMocks()
    server.use(
      http.get(`${API}/student/search/filters/departments`, () => ok({ departments: [{ name: 'CS', student_count: 3 }] })),
      http.get(`${API}/student/search/filters/class-levels`, () => ok({ class_levels: [{ name: '200 Level', student_count: 3 }] })),
    )
    const seen: URLSearchParams[] = []
    server.use(http.get(U, ({ request }) => (seen.push(new URL(request.url).searchParams), ok({ users: [person(2)], pagination: pg(25, Number(new URL(request.url).searchParams.get('page'))) }))))
    const user = userEvent.setup()
    renderWithProviders(<SearchPage />, { route: '/search?q=bob&tab=users&dept=CS&level=200%20Level', path: '/search' })
    await screen.findByRole('link', { name: /Person 2/ })
    expect(Object.fromEntries(seen[0]!)).toMatchObject({ type: 'users', department: 'CS', class_level: '200 Level' })
    await user.click(screen.getByRole('button', { name: 'Next page' }))
    await waitFor(() => expect(seen.at(-1)!.get('page')).toBe('2'))
  })

  it('filters threads to open ones', async () => {
    homeMocks()
    const seen: URLSearchParams[] = []
    server.use(http.get(U, ({ request }) => (seen.push(new URL(request.url).searchParams), ok({ threads: [thread(3)], pagination: pg(1) }))))
    const user = userEvent.setup()
    renderWithProviders(<SearchPage />, { route: '/search?q=study&tab=threads', path: '/search' })
    await screen.findByRole('link', { name: /Thread 3/ })
    await user.click(screen.getByRole('checkbox', { name: /Only threads that are open/ }))
    await waitFor(() => expect(seen.at(-1)!.get('is_open')).toBe('true'))
  })

  it('says when nothing matches and when the box has one character', async () => {
    homeMocks()
    server.use(http.get(U, () => ok({ all: { posts: [], users: [], threads: [] }, counts: { posts: 0, users: 0, threads: 0, total: 0 } })))
    const first = renderWithProviders(<SearchPage />, { route: '/search?q=zzzz', path: '/search' })
    expect(await screen.findByText('No results for “zzzz”')).toBeInTheDocument()
    first.unmount()

    renderWithProviders(<SearchPage />, { route: '/search?q=a', path: '/search' })
    expect(await screen.findByText('Type at least 2 characters to search.')).toBeInTheDocument()
  })

  it('offers suggestions as you type and each goes to its page', async () => {
    homeMocks()
    server.use(
      http.get(`${API}/student/search/suggestions`, () =>
        ok({ query: 'bo', suggestions: [{ type: 'user', id: 7, text: 'bob99', display: '@bob99 - Bob', avatar: null }, { type: 'post', id: 5, text: 'Bobbing limits', display: '📄 Bobbing limits', post_type: 'question' }] }),
      ),
    )
    const user = userEvent.setup()
    mount()
    await user.type(screen.getByRole('searchbox', { name: 'Search' }), 'bo')
    const list = await screen.findByRole('list', { name: 'Suggestions' })
    expect(within(list).getByRole('link', { name: /@bob99/ })).toHaveAttribute('href', '/u/bob99')
    expect(within(list).getByRole('link', { name: /Bobbing limits/ })).toHaveAttribute('href', '/posts/5')
  })

  it('clears recent searches at once', async () => {
    homeMocks({ history: ['graphs', 'limits'] })
    let cleared = false
    server.use(
      http.get(`${API}/student/search/history`, () => ok({ recent_searches: cleared ? [] : ['graphs', 'limits'] })),
      http.delete(`${API}/student/search/history`, () => ((cleared = true), HttpResponse.json({ status: 'success' }))),
    )
    const user = userEvent.setup()
    mount()
    await screen.findByRole('button', { name: 'limits' })
    await user.click(screen.getByRole('button', { name: 'Clear' }))
    await waitFor(() => expect(screen.queryByRole('button', { name: 'limits' })).not.toBeInTheDocument())
    expect(cleared).toBe(true)
  })

  it('shows trending posts and top contributors on the empty search page', async () => {
    homeMocks()
    server.use(
      http.get(`${API}/student/search/posts/trending`, () => ok({ trending_posts: [{ id: 4, title: 'Hot topic', post_type: 'discussion', department: 'CS', likes_count: 9, comments_count: 2, views: 5, posted_at: '2026-12-01T10:00:00', author: { username: 'bob', name: 'Bob', avatar: null } }] })),
      http.get(`${API}/student/search/users/top-contributors`, () => ok({ top_contributors: [{ rank: 1, id: 1, username: 'ace', name: 'Ace Ola', avatar: null, department: 'CS', reputation: 120, reputation_level: 'Expert', total_posts: 3, total_helpful: 2 }] })),
    )
    mount()
    expect(await screen.findByRole('link', { name: /Hot topic/ })).toHaveAttribute('href', '/posts/4')
    expect(await screen.findByRole('link', { name: /Ace Ola/ })).toHaveAttribute('href', '/u/ace')
  })
})
