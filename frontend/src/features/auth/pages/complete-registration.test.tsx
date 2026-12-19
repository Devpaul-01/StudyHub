import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse } from 'msw'
import { makeUser, renderWithProviders } from '@/test/render'
import { API, server } from '@/test/server'
import { CompleteRegistrationPage } from './complete-registration'

const pendingUser = makeUser({ status: 'pending_username', username: null, email: 'ada@example.edu' })
const available = http.post(`${API}/student/check-username`, () => HttpResponse.json({ status: 'success', message: 'Username available', data: { available: true } }))
const mount = (route = '/complete-registration', user: ReturnType<typeof makeUser> | null = pendingUser) =>
  renderWithProviders(<CompleteRegistrationPage />, { route, path: '/complete-registration', user })

beforeEach(() => {
  document.cookie = 'csrf_token=abc'
})
afterEach(() => {
  document.cookie = 'csrf_token=; max-age=0'
})

describe('CompleteRegistrationPage', () => {
  it('registers with the session user’s email, then adopts the new session and goes home', async () => {
    let body: unknown
    server.use(
      available,
      http.post(`${API}/student/complete-registration`, async ({ request }) => {
        body = await request.json()
        return HttpResponse.json({ status: 'success', message: 'Registration complete!', data: { username: 'ada99' } })
      }),
      http.get(`${API}/student/users/me`, () => HttpResponse.json({ status: 'success', data: { user: makeUser({ username: 'ada99' }) } })),
    )
    const user = userEvent.setup()
    const { router } = mount()
    await user.type(screen.getByLabelText('Username'), 'Ada99')
    expect(await screen.findByText('@ada99 is available.')).toBeInTheDocument()
    await user.type(screen.getByLabelText('Password'), 'secret1')
    await user.type(screen.getByLabelText('Repeat password'), 'secret1')
    await user.click(screen.getByRole('button', { name: 'Finish sign-up' }))
    await waitFor(() => expect(router.state.location.pathname).toBe('/onboarding'))
    expect(body).toEqual({ email: 'ada@example.edu', username: 'ada99', password: 'secret1', confirm_password: 'secret1' })
  })

  it('rejects usernames the backend would, without asking the server', async () => {
    const user = userEvent.setup()
    mount()
    await user.type(screen.getByLabelText('Username'), 'ada_99')
    await user.type(screen.getByLabelText('Password'), 'secret1')
    await user.type(screen.getByLabelText('Repeat password'), 'secret1')
    await user.click(screen.getByRole('button', { name: 'Finish sign-up' }))
    expect(await screen.findByText(/3-20 lowercase letters and numbers/)).toBeInTheDocument()
  })

  it('shows "taken" live from the availability check', async () => {
    server.use(http.post(`${API}/student/check-username`, () => HttpResponse.json({ status: 'error', message: 'Username taken' }, { status: 400 })))
    const user = userEvent.setup()
    mount()
    await user.type(screen.getByLabelText('Username'), 'ada99')
    expect(await screen.findByText('Username taken')).toBeInTheDocument()
  })

  it('uses ?email= when there is no session (login and Google redirects)', async () => {
    let body: { email?: string } = {}
    server.use(
      available,
      http.post(`${API}/student/complete-registration`, async ({ request }) => {
        body = (await request.json()) as { email?: string }
        return HttpResponse.json({ status: 'success', message: 'ok', data: { username: 'ada99' } })
      }),
      http.get(`${API}/student/users/me`, () => HttpResponse.json({ status: 'success', data: { user: makeUser() } })),
    )
    const user = userEvent.setup()
    mount('/complete-registration?email=Pending%40Example.edu', null)
    await user.type(await screen.findByLabelText('Username'), 'ada99')
    await user.type(screen.getByLabelText('Password'), 'secret1')
    await user.type(screen.getByLabelText('Repeat password'), 'secret1')
    await user.click(screen.getByRole('button', { name: 'Finish sign-up' }))
    await waitFor(() => expect(body.email).toBe('pending@example.edu'))
  })

  it('asks Google’s proof for the email of a brand-new Google user', async () => {
    server.use(http.get(`${API}/student/google_temp_info`, () => HttpResponse.json({ status: 'success', email: 'gina@gmail.com', name: 'Gina' })))
    mount('/complete-registration', null)
    expect(await screen.findByText('gina@gmail.com')).toBeInTheDocument()
  })

  it('lets a Google visitor cancel, which clears the server-side proof and goes to sign-in', async () => {
    let cleared = 0
    server.use(
      http.get(`${API}/student/google_temp_info`, () => HttpResponse.json({ status: 'success', email: 'gina@gmail.com', name: 'Gina' })),
      http.post(`${API}/student/clear-session`, () => ((cleared += 1), HttpResponse.json({ status: 'success' }))),
    )
    const user = userEvent.setup()
    const { router } = mount('/complete-registration', null)
    await user.click(await screen.findByRole('button', { name: 'Not you? Cancel' }))
    await waitFor(() => expect(router.state.location.pathname).toBe('/login'))
    expect(cleared).toBe(1)
  })

  it('does not offer cancel to someone who is signed in or arrived by email link', async () => {
    mount('/complete-registration?email=a%40b.edu', null)
    await screen.findByText('a@b.edu')
    expect(screen.queryByRole('button', { name: 'Not you? Cancel' })).not.toBeInTheDocument()
  })

  it('explains itself when no account can be identified', async () => {
    server.use(http.get(`${API}/student/google_temp_info`, () => HttpResponse.json({ status: 'success', email: null, name: null })))
    mount('/complete-registration', null)
    expect(await screen.findByText('We can’t tell which account this is')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Sign in' })).toHaveAttribute('href', '/login')
  })

  it('sends an already-registered user home instead of showing the form', async () => {
    const { router } = mount('/complete-registration', makeUser())
    await waitFor(() => expect(router.state.location.pathname).toBe('/'))
  })

  it('turns the backend’s bare "Unauthorized" into something actionable', async () => {
    server.use(
      available,
      http.post(`${API}/student/complete-registration`, () => HttpResponse.json({ status: 'error', message: 'Unauthorized' }, { status: 401 })),
    )
    const user = userEvent.setup()
    mount()
    await user.type(screen.getByLabelText('Username'), 'ada99')
    await user.type(screen.getByLabelText('Password'), 'secret1')
    await user.type(screen.getByLabelText('Repeat password'), 'secret1')
    await user.click(screen.getByRole('button', { name: 'Finish sign-up' }))
    expect(await screen.findByRole('alert')).toHaveTextContent(/couldn’t confirm this is your account/)
  })
})
