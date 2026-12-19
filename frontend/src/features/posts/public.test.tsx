import { screen } from '@testing-library/react'
import { http, HttpResponse } from 'msw'
import { useParams } from 'react-router'
import { renderWithProviders } from '@/test/render'
import { API, server } from '@/test/server'
import { PostCard, usePost } from './public'

describe('PostCard', () => {
  it('links the title to the post and the author to their profile', () => {
    renderWithProviders(
      <PostCard
        post={{ id: 9, title: 'How do limits work?', excerpt: 'I am stuck on epsilon-delta.', post_type: 'question', is_solved: true, comments_count: 3, posted_at: '2026-12-01T10:00:00', author: { id: 2, username: 'bob', name: 'Bob Lee', avatar: null } }}
      />,
    )
    expect(screen.getByRole('link', { name: 'How do limits work?' })).toHaveAttribute('href', '/posts/9')
    expect(screen.getByRole('link', { name: 'Bob Lee' })).toHaveAttribute('href', '/u/bob')
    expect(screen.getByText('Solved')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: '3 comments' })).toHaveAttribute('href', '/posts/9')
    // No viewer data in the payload: no like or bookmark buttons on an embed.
    expect(screen.queryByRole('button')).not.toBeInTheDocument()
  })

  it('renders with only the guaranteed fields', () => {
    renderWithProviders(<PostCard post={{ id: 1, title: 'Bare' }} />)
    expect(screen.getByRole('link', { name: 'Bare' })).toHaveAttribute('href', '/posts/1')
  })
})

function Probe() {
  const { postId } = useParams()
  const { data, isPending } = usePost(postId)
  return <p>{isPending ? 'loading' : `${data?.post.title} by ${data?.author?.name}`}</p>
}

describe('usePost', () => {
  it('loads the grouped detail payload', async () => {
    server.use(
      http.get(`${API}/student/posts/5`, () =>
        HttpResponse.json({ status: 'success', data: { post: { id: 5, title: 'Detail' }, author: { id: 2, name: 'Bob Lee' } } }),
      ),
    )
    renderWithProviders(<Probe />, { route: '/posts/5', path: '/posts/:postId' })
    expect(await screen.findByText('Detail by Bob Lee')).toBeInTheDocument()
  })
})
