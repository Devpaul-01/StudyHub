import { screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse } from 'msw'
import { renderWithProviders } from '@/test/render'
import { API, server } from '@/test/server'
import { MyPostsPage } from './my-posts'

const mine = (id: number) => ({ id, title: `Mine ${id}`, post_type: 'question', is_solved: false, reactions_count: 0, comments_count: 0, is_pinned: false, views_count: 3, posted_at: '2026-12-01T10:00:00' })

describe('MyPostsPage', () => {
  it('pages by number using the server total', async () => {
    const pages: (string | null)[] = []
    server.use(
      http.get(`${API}/student/posts/my-posts`, ({ request }) => {
        const page = new URL(request.url).searchParams.get('page')
        pages.push(page)
        const items = page === '2' ? [mine(21)] : Array.from({ length: 20 }, (_, i) => mine(i + 1))
        return HttpResponse.json({ status: 'success', data: { posts: items, pagination: { page: Number(page ?? 1), total: 21, pages: 2 } } })
      }),
    )
    const user = userEvent.setup()
    renderWithProviders(<MyPostsPage />)
    expect(await screen.findByRole('link', { name: 'Mine 1' })).toBeInTheDocument()
    expect(screen.getByText('1–20 of 21')).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Next page' }))
    expect(await screen.findByRole('link', { name: 'Mine 21' })).toBeInTheDocument()
    expect(pages).toEqual(['1', '2'])
  })

  it('invites the first post when there are none', async () => {
    server.use(http.get(`${API}/student/posts/my-posts`, () => HttpResponse.json({ status: 'success', data: { posts: [], pagination: { page: 1, total: 0, pages: 0 } } })))
    renderWithProviders(<MyPostsPage />)
    expect(await screen.findByText('You haven’t posted yet')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Write your first post' })).toHaveAttribute('href', '/posts/new')
  })
})
