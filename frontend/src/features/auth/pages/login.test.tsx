import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse } from 'msw'
import { makeUser, renderWithProviders } from '@/test/render'
import { API, server } from '@/test/server'
import { LoginPage } from './login'

const signIn = (redirect: string, userOver = {}) => [
  http.post(`${API}/student/login`, () => HttpResponse.json({ status: 'success', message: 'ok', data: { user: { id: 1, name: 'Ada', username: null, email: 'ada@example.edu' }, redirect } })),
  http.get(`${API}/student/users/me`, () => HttpResponse.json({ status: 'success', data: { user: makeUser(userOver) } })),
]

async function submit() {
  const user = userEvent.setup()
  await user.type(screen.getByLabelText('Username or email'), 'ada')
  await user.type(screen.getByLabelText('Password'), 'secret1')
  await user.click(screen.getByRole('button', { name: 'Sign in' }))
}

describe('LoginPage', () => {
  it('sends a half-registered account to finish registering, mapping the server path', async () => {
    server.use(...signIn('/student/complete-registration?email=ada%40example.edu', { status: 'pending_username', username: null }))
    const { router } = renderWithProviders(<LoginPage />, { route: '/login?next=/posts/5', path: '/login', user: null })
    await submit()
    await waitFor(() => expect(router.state.location.pathname).toBe('/complete-registration'))
    expect(router.state.location.search).toBe('?email=ada%40example.edu')
  })

  it('still honours ?next= for a normal sign-in and ignores the server’s legacy path', async () => {
    server.use(...signIn('/student/profile/homepage'))
    const { router } = renderWithProviders(<LoginPage />, { route: '/login?next=/posts/5', path: '/login', user: null })
    await submit()
    await waitFor(() => expect(router.state.location.pathname).toBe('/posts/5'))
  })

  it.each([
    ['oauth_failed', /Google sign-in didn’t work/],
    ['email_not_verified', /Google hasn’t verified/],
    ['account_exists_use_password', /already has a StudyHub account with a password/],
    ['account_inactive', /isn’t active/],
  ])('explains the Google failure ?error=%s', (code, text) => {
    renderWithProviders(<LoginPage />, { route: `/login?error=${code}`, path: '/login', user: null })
    expect(screen.getByRole('alert')).toHaveTextContent(text)
  })

  it('ignores an unknown ?error= code', () => {
    renderWithProviders(<LoginPage />, { route: '/login?error=whatever', path: '/login', user: null })
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('links to Google, register and forgot-password, and confirms a password change', () => {
    renderWithProviders(<LoginPage />, { route: '/login?reason=password_reset', path: '/login', user: null })
    expect(screen.getByRole('link', { name: /continue with google/i })).toHaveAttribute('href', '/api/google/start')
    expect(screen.getByRole('link', { name: 'Create an account' })).toHaveAttribute('href', '/register')
    expect(screen.getByRole('link', { name: 'Forgot your password?' })).toHaveAttribute('href', '/forgot-password')
    expect(screen.getByText('Your password was changed. Sign in with the new one.')).toBeInTheDocument()
  })
})
