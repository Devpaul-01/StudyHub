import { useQuery } from '@tanstack/react-query'
import { screen } from '@testing-library/react'
import { http, HttpResponse } from 'msw'
import { useParams } from 'react-router'
import { api } from '@/core/api'
import { useCurrentUser } from '@/core/auth/use-auth'
import { makeUser, renderWithProviders } from './render'
import { API, server } from './server'

function Page() {
  const { postId } = useParams()
  const me = useCurrentUser()
  const { data, isPending } = useQuery({ queryKey: ['post', postId], queryFn: ({ signal }) => api.get<{ title: string }>(`/student/posts/${postId}`, { signal }) })
  return <p>{isPending ? 'loading' : `${me.name}: ${data?.title}`}</p>
}

describe('renderWithProviders', () => {
  it('provides route params, a signed-in user and the shared API client', async () => {
    server.use(http.get(`${API}/student/posts/7`, () => HttpResponse.json({ status: 'success', data: { title: 'Hello' } })))
    renderWithProviders(<Page />, { route: '/posts/7', path: '/posts/:postId', user: makeUser({ name: 'Bob' }) })
    expect(await screen.findByText('Bob: Hello')).toBeInTheDocument()
  })
})
