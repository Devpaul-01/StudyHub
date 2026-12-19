import { screen, waitFor } from '@testing-library/react'
import { http, HttpResponse } from 'msw'
import { makeUser, renderWithProviders } from '@/test/render'
import { API, server } from '@/test/server'
import { VerifyEmailPage } from './verify-email'

const pending = makeUser({ status: 'pending_verification', username: null })
const meHandler = (u = pending) => http.get(`${API}/student/users/me`, () => HttpResponse.json({ status: 'success', data: { user: u } }))

beforeEach(() => {
  document.cookie = 'csrf_token=abc'
})
afterEach(() => {
  document.cookie = 'csrf_token=; max-age=0'
})

describe('VerifyEmailPage', () => {
  it('spends the token once when the page mounts twice, then continues to complete-registration', async () => {
    let posts = 0
    server.use(
      http.post(`${API}/student/verify-email/tok1`, () => {
        posts += 1
        return HttpResponse.json({ status: 'success', message: 'Email verified successfully!', data: { email: 'a@b.edu', redirect_url: '/student/onboard/a%40b.edu' } })
      }),
      meHandler(),
    )
    // Two instances stand in for StrictMode's second mount: they must share one request.
    const { router } = renderWithProviders(
      <>
        <VerifyEmailPage />
        <VerifyEmailPage />
      </>,
      { route: '/verify-email/tok1', path: '/verify-email/:token', user: null },
    )
    await waitFor(() => expect(router.state.location.pathname).toBe('/complete-registration'))
    expect(posts).toBe(1)
  })

  it('goes home when the account was already complete', async () => {
    server.use(
      http.post(`${API}/student/verify-email/tok2`, () => HttpResponse.json({ status: 'success', message: 'Email already verified!', data: { email: 'a@b.edu', already_verified: true } })),
      meHandler(makeUser()),
    )
    const { router } = renderWithProviders(<VerifyEmailPage />, { route: '/verify-email/tok2', path: '/verify-email/:token', user: null })
    await waitFor(() => expect(router.state.location.pathname).toBe('/'))
  })

  it('explains an already-used link without calling it broken', async () => {
    server.use(
      http.post(`${API}/student/verify-email/tok3`, () =>
        HttpResponse.json({ status: 'error', message: 'This link was already used. Sign in to continue, or request a new link from the sign-up page.', data: { already_verified: true, login_url: '/student/login' } }, { status: 400 }),
      ),
    )
    renderWithProviders(<VerifyEmailPage />, { route: '/verify-email/tok3', path: '/verify-email/:token', user: null })
    expect(await screen.findByRole('heading', { name: 'Link already used' })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Sign in' })).toHaveAttribute('href', '/login')
    expect(screen.queryByRole('link', { name: 'Get a new link' })).not.toBeInTheDocument()
  })

  it('offers a new link when the token is invalid or expired', async () => {
    server.use(http.post(`${API}/student/verify-email/bad`, () => HttpResponse.json({ status: 'error', message: 'This verification link is invalid or has expired.' }, { status: 400 })))
    renderWithProviders(<VerifyEmailPage />, { route: '/verify-email/bad', path: '/verify-email/:token', user: null })
    expect(await screen.findByText('This verification link is invalid or has expired.')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Get a new link' })).toHaveAttribute('href', '/register')
  })
})
