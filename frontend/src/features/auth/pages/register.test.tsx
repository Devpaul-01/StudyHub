import { screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse } from 'msw'
import { renderWithProviders } from '@/test/render'
import { API, server } from '@/test/server'
import { RegisterPage } from './register'

const GENERIC = 'Check your email for the next step. If you already have an account, sign in or reset your password instead.'

describe('RegisterPage', () => {
  it('sends the name and normalised email and shows the backend message as written', async () => {
    let body: unknown
    server.use(
      http.post(`${API}/student/register`, async ({ request }) => {
        body = await request.json()
        return HttpResponse.json({ status: 'success', message: GENERIC })
      }),
    )
    const user = userEvent.setup()
    renderWithProviders(<RegisterPage />, { route: '/register', user: null })
    await user.type(screen.getByLabelText(/full name/i), '  Ada Lovelace ')
    await user.type(screen.getByLabelText(/^email/i), 'Ada@Example.EDU')
    await user.click(screen.getByRole('button', { name: 'Create account' }))

    expect(await screen.findByText(GENERIC)).toBeInTheDocument()
    expect(body).toEqual({ full_name: 'Ada Lovelace', email: 'ada@example.edu' })
  })

  it('does not call the server for an invalid email', async () => {
    const user = userEvent.setup()
    renderWithProviders(<RegisterPage />, { route: '/register', user: null })
    await user.type(screen.getByLabelText(/full name/i), 'Ada')
    await user.type(screen.getByLabelText(/^email/i), 'not-an-email')
    await user.click(screen.getByRole('button', { name: 'Create account' }))
    expect(await screen.findByText('Enter a valid email address')).toBeInTheDocument()
  })

  it('shows a server failure in the form banner', async () => {
    server.use(http.post(`${API}/student/register`, () => HttpResponse.json({ status: 'error', message: 'We couldn’t send the email right now. Please try again in a few minutes.' }, { status: 503 })))
    const user = userEvent.setup()
    renderWithProviders(<RegisterPage />, { route: '/register', user: null })
    await user.type(screen.getByLabelText(/full name/i), 'Ada')
    await user.type(screen.getByLabelText(/^email/i), 'ada@example.edu')
    await user.click(screen.getByRole('button', { name: 'Create account' }))
    // 5xx wording is never trusted: the generic message is shown instead.
    expect(await screen.findByRole('alert')).toHaveTextContent(/something went wrong on our side/i)
  })

  it('can resend the link for the address it sent to', async () => {
    let resent: unknown
    server.use(
      http.post(`${API}/student/register`, () => HttpResponse.json({ status: 'success', message: GENERIC })),
      http.post(`${API}/student/resend-verification`, async ({ request }) => {
        resent = await request.json()
        return HttpResponse.json({ status: 'success', message: 'If that email is waiting to be verified, we’ve sent a new link.' })
      }),
    )
    const user = userEvent.setup()
    renderWithProviders(<RegisterPage />, { route: '/register', user: null })
    await user.type(screen.getByLabelText(/full name/i), 'Ada')
    await user.type(screen.getByLabelText(/^email/i), 'ada@example.edu')
    await user.click(screen.getByRole('button', { name: 'Create account' }))
    await user.click(await screen.findByRole('button', { name: 'Send the link again' }))
    expect(await screen.findByText(/we’ve sent a new link/)).toBeInTheDocument()
    expect(resent).toEqual({ email: 'ada@example.edu' })
  })

  it('offers Google as a full-page link through the API proxy', () => {
    renderWithProviders(<RegisterPage />, { route: '/register', user: null })
    expect(screen.getByRole('link', { name: /sign up with google/i })).toHaveAttribute('href', '/api/google/start')
  })
})
