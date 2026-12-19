import { screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse } from 'msw'
import { renderWithProviders } from '@/test/render'
import { API, server } from '@/test/server'
import { TagPage, TagsPage } from './tags-pages'

describe('TagsPage', () => {
  it('lists tags in the server’s order and filters them as you type', async () => {
    server.use(http.get(`${API}/student/posts/tags`, () => HttpResponse.json({ status: 'success', data: { calculus: 2, programming: 10 }, ranked: [{ tag: 'programming', count: 10 }, { tag: 'calculus', count: 2 }] })))
    const user = userEvent.setup()
    renderWithProviders(<TagsPage />, { route: '/tags' })
    const list = await screen.findByRole('list', { name: 'Tags' })
    expect([...list.querySelectorAll('a')].map((a) => a.getAttribute('href'))).toEqual(['/tags/programming', '/tags/calculus'])
    await user.type(screen.getByRole('searchbox', { name: 'Filter tags' }), '#calc')
    expect(screen.queryByRole('link', { name: /programming/ })).not.toBeInTheDocument()
    await user.clear(screen.getByRole('searchbox', { name: 'Filter tags' }))
    await user.type(screen.getByRole('searchbox', { name: 'Filter tags' }), 'zzz')
    expect(screen.getByText('No tag matches “zzz”.')).toBeInTheDocument()
  })

  it('falls back to the plain tag map when there is no ranked list', async () => {
    server.use(http.get(`${API}/student/posts/tags`, () => HttpResponse.json({ status: 'success', data: { a: 1, b: 5 } })))
    renderWithProviders(<TagsPage />, { route: '/tags' })
    const list = await screen.findByRole('list', { name: 'Tags' })
    expect([...list.querySelectorAll('a')].map((a) => a.getAttribute('href'))).toEqual(['/tags/b', '/tags/a'])
  })

  it('says so when there are no tags', async () => {
    server.use(http.get(`${API}/student/posts/tags`, () => HttpResponse.json({ status: 'success', data: {}, ranked: [] })))
    renderWithProviders(<TagsPage />, { route: '/tags' })
    expect(await screen.findByText('No tags yet')).toBeInTheDocument()
  })
})

const tagPost = (id: number) => ({ id, title: `Tagged ${id}`, post_type: 'discussion', tags: ['programming'], reactions_count: 0, comments_count: 0, posted_at: '2026-12-01T10:00:00', author: { id: 1, username: 'bob', name: 'Bob', avatar: null }, user_interactions: { user_reacted: false, bookmarked: false, user_followed: false, reaction_type: null, requested_thread: null, is_thread_member: false } })

describe('TagPage', () => {
  it('requests the decoded tag, pages by number, and shows its posts', async () => {
    const urls: string[] = []
    server.use(
      http.get(`${API}/student/posts/tags/:tag`, ({ request }) => {
        urls.push(new URL(request.url).pathname + new URL(request.url).search)
        return HttpResponse.json({ status: 'success', data: { tag: 'c++', posts: [tagPost(1)], pagination: { page: 1, per_page: 20, total: 21, pages: 2 } } })
      }),
    )
    const user = userEvent.setup()
    renderWithProviders(<TagPage />, { route: '/tags/c%2B%2B', path: '/tags/:tag' })
    expect(await screen.findByRole('heading', { name: '#c++' })).toBeInTheDocument()
    expect(await screen.findByRole('link', { name: 'Tagged 1' })).toBeInTheDocument()
    expect(urls[0]).toBe('/api/student/posts/tags/c%2B%2B?page=1&per_page=20')
    await user.click(screen.getByRole('button', { name: 'Next page' }))
    await screen.findByRole('link', { name: 'Tagged 1' })
    expect(urls.at(-1)).toContain('page=2')
  })

  it('shows an empty state for a tag nobody used', async () => {
    server.use(http.get(`${API}/student/posts/tags/:tag`, () => HttpResponse.json({ status: 'success', data: { tag: 'nope', posts: [], pagination: { page: 1, per_page: 20, total: 0, pages: 0 } } })))
    renderWithProviders(<TagPage />, { route: '/tags/nope', path: '/tags/:tag' })
    expect(await screen.findByText('No posts tagged #nope')).toBeInTheDocument()
  })
})
