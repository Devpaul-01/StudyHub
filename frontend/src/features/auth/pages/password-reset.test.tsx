import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse } from 'msw'
import { makeUser, renderWithProviders } from '@/test/render'
import { API, server } from '@/test/server'
import { ForgotPasswordPage } from './forgot-password'
import { ResetPasswordPage } from './reset-password'

const RESET_MESSAGE = 'If an account exists for that email or username, a password reset link has been sent.'

describe('ForgotPasswordPage', () => {
  it('posts the identifier as `data` and shows the backend message unchanged', async () => {
    let body: unknown
    server.use(
      http.post(`${API}/student/validate-user`, async ({ request }) => {
        body = await request.json()
        return HttpResponse.json({ status: 'success', message: RESET_MESSAGE })
      }),
    )
    const user = userEvent.setup()
    renderWithProviders(<ForgotPasswordPage />, { route: '/forgot-password', user: null })
    await user.type(screen.getByLabelText(/email or username/i), ' Ada@Example.edu ')
    await user.click(screen.getByRole('button', { name: 'Send reset link' }))
    expect(await screen.findByText(RESET_MESSAGE)).toBeInTheDocument()
    expect(body).toEqual({ data: 'Ada@Example.edu' })
  })

  it('shows the rate-limit message from the server', async () => {
    server.use(http.post(`${API}/student/validate-user`, () => HttpResponse.json({ status: 'error', message: 'Too many requests for this account. Please try again later.' }, { status: 429 })))
    const user = userEvent.setup()
    renderWithProviders(<ForgotPasswordPage />, { route: '/forgot-password', user: null })
    await user.type(screen.getByLabelText(/email or username/i), 'ada')
    await user.click(screen.getByRole('button', { name: 'Send reset link' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Too many requests for this account')
  })
})

const peek = (token: string, email = 'ada@example.edu') =>
  http.post(`${API}/student/verify-reset/${token}`, () => HttpResponse.json({ status: 'success', message: 'Password Reset Link Verified!', data: { email, token, redirect_url: '/student/set-password?token=x' } }))

const mount = (token: string) => renderWithProviders(<ResetPasswordPage />, { route: `/reset-password/${token}`, path: '/reset-password/:token', user: null })

describe('ResetPasswordPage', () => {
  it('rejects a bad link with a way to ask for another', async () => {
    server.use(http.post(`${API}/student/verify-reset/bad`, () => HttpResponse.json({ status: 'error', message: 'Reset link is invalid or has expired.' }, { status: 400 })))
    mount('bad')
    expect(await screen.findByText('Reset link is invalid or has expired.')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Request a new link' })).toHaveAttribute('href', '/forgot-password')
  })

  it('checks the two passwords match before calling the server', async () => {
    server.use(peek('t1'))
    const user = userEvent.setup()
    mount('t1')
    await user.type(await screen.findByLabelText('New password'), 'secret1')
    await user.type(screen.getByLabelText('Repeat new password'), 'secret2')
    await user.click(screen.getByRole('button', { name: /save password/i }))
    expect(await screen.findByText('Passwords do not match')).toBeInTheDocument()
  })

  it('sets the password, then signs the user in with it (the backend does not) and goes home', async () => {
    let setBody: unknown
    let loginBody: unknown
    server.use(
      peek('t2'),
      http.post(`${API}/student/set-password`, async ({ request }) => {
        setBody = await request.json()
        return HttpResponse.json({ status: 'success', message: 'Password reset complete. You can now sign in.', data: { redirect_url: '/student/login' } })
      }),
      http.post(`${API}/student/login`, async ({ request }) => {
        loginBody = await request.json()
        return HttpResponse.json({ status: 'success', message: 'Welcome back', data: { user: { id: 1, name: 'Ada', username: 'ada', email: 'ada@example.edu' }, redirect: '/student/profile/homepage' } })
      }),
      http.get(`${API}/student/users/me`, () => HttpResponse.json({ status: 'success', data: { user: makeUser({ email: 'ada@example.edu' }) } })),
    )
    const user = userEvent.setup()
    const { router } = mount('t2')
    await user.type(await screen.findByLabelText('New password'), 'secret1')
    await user.type(screen.getByLabelText('Repeat new password'), 'secret1')
    await user.click(screen.getByRole('button', { name: /save password/i }))
    await waitFor(() => expect(router.state.location.pathname).toBe('/'))
    expect(setBody).toEqual({ token: 't2', password: 'secret1', confirm_password: 'secret1' })
    expect(loginBody).toEqual({ username_or_email: 'ada@example.edu', password: 'secret1' })
  })

  it('falls back to the sign-in page, with a note, if the automatic sign-in fails', async () => {
    server.use(
      peek('t3'),
      http.post(`${API}/student/set-password`, () => HttpResponse.json({ status: 'success', message: 'Password reset complete. You can now sign in.' })),
      http.post(`${API}/student/login`, () => HttpResponse.json({ status: 'error', message: 'Invalid credentials' }, { status: 400 })),
    )
    const user = userEvent.setup()
    const { router } = mount('t3')
    await user.type(await screen.findByLabelText('New password'), 'secret1')
    await user.type(screen.getByLabelText('Repeat new password'), 'secret1')
    await user.click(screen.getByRole('button', { name: /save password/i }))
    await waitFor(() => expect(router.state.location.pathname).toBe('/login'))
    expect(router.state.location.search).toBe('?reason=password_reset')
  })

  it('keeps the form and shows the reason when the server refuses the new password', async () => {
    server.use(
      peek('t4'),
      http.post(`${API}/student/set-password`, () => HttpResponse.json({ status: 'error', message: 'Reset link is invalid or has expired.' }, { status: 400 })),
    )
    const user = userEvent.setup()
    mount('t4')
    await user.type(await screen.findByLabelText('New password'), 'secret1')
    await user.type(screen.getByLabelText('Repeat new password'), 'secret1')
    await user.click(screen.getByRole('button', { name: /save password/i }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Reset link is invalid or has expired.')
  })
})
