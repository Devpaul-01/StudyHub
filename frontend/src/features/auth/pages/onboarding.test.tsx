import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse } from 'msw'
import { renderWithProviders } from '@/test/render'
import { API, server } from '@/test/server'
import { OnboardingPage } from './onboarding'

const person = (id: number, over: Record<string, unknown> = {}) => ({
  user: { id, username: `u${id}`, name: `Person ${id}`, avatar: null, department: 'Computer Science', class_level: '200 Level' },
  match_score: 55,
  reasons: ['Same department'],
  ...over,
})

const suggestions = (matches: unknown[]) => http.get(`${API}/student/connections/onboarding/suggestions`, () => HttpResponse.json({ status: 'success', data: { matches } }))

describe('OnboardingPage', () => {
  it('saves the answers as the server expects them, then shows suggestions', async () => {
    let body: unknown
    let url = ''
    server.use(
      http.post(`${API}/student/onboard/:email`, async ({ request }) => {
        url = new URL(request.url).pathname
        body = await request.json()
        return HttpResponse.json({ status: 'success', message: 'Preferences updated', data: {} })
      }),
      suggestions([person(5)]),
    )
    const user = userEvent.setup()
    renderWithProviders(<OnboardingPage />, { route: '/onboarding' })
    await user.type(screen.getByLabelText('Department'), ' Computer Science ')
    await user.type(screen.getByLabelText('Subjects you’re studying'), 'calculus, , physics')
    await user.click(screen.getByLabelText('Studying in groups'))
    await user.click(screen.getByRole('checkbox', { name: 'Monday evening' }))
    await user.click(screen.getByRole('checkbox', { name: 'Monday morning' }))
    await user.click(screen.getByRole('checkbox', { name: 'Sunday afternoon' }))
    await user.click(screen.getByRole('checkbox', { name: 'Sunday afternoon' })) // toggled back off
    await user.click(screen.getByRole('button', { name: 'Save and continue' }))

    expect(await screen.findByText('Person 5')).toBeInTheDocument()
    expect(url).toBe('/api/student/onboard/alice%40example.edu')
    expect(body).toEqual({
      department: 'Computer Science',
      class_level: '',
      subjects: ['calculus', 'physics'],
      help_subjects: [],
      strong_subjects: [],
      learning_style: '',
      study_preferences: ['group-study'],
      session_length: '',
      study_schedule: { Monday: ['morning', 'evening'] },
    })
  })

  it('shows the server’s validation message and stays on the questions', async () => {
    server.use(http.post(`${API}/student/onboard/:email`, () => HttpResponse.json({ status: 'error', message: 'department cannot contain \'<\' or \'>\'' }, { status: 400 })))
    const user = userEvent.setup()
    renderWithProviders(<OnboardingPage />, { route: '/onboarding' })
    await user.click(screen.getByRole('button', { name: 'Save and continue' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('department cannot contain')
    expect(screen.queryByText('People you may want to know')).not.toBeInTheDocument()
  })

  it('can skip the questions without calling the server', async () => {
    let saved = false
    server.use(http.post(`${API}/student/onboard/:email`, () => ((saved = true), HttpResponse.json({ status: 'success' }))), suggestions([person(5)]))
    const user = userEvent.setup()
    renderWithProviders(<OnboardingPage />, { route: '/onboarding' })
    await user.click(screen.getByRole('button', { name: 'Skip for now' }))
    expect(await screen.findByText('Person 5')).toBeInTheDocument()
    expect(saved).toBe(false)
  })

  it('connects one person, then everyone else, and leaves for the feed', async () => {
    const singles: string[] = []
    let all: unknown
    server.use(
      suggestions([person(5), person(6), person(7, { match_score: null, reasons: ['Active member'] })]),
      http.post(`${API}/student/connections/onboarding/connect/:id`, ({ params }) => {
        singles.push(String(params.id))
        return HttpResponse.json({ status: 'success', data: { sent: [Number(params.id)], accepted: [], skipped: [] } }, { status: 201 })
      }),
      http.post(`${API}/student/connections/onboarding/connect-all`, async ({ request }) => {
        all = await request.json()
        return HttpResponse.json({ status: 'success', data: { sent: [6, 7], accepted: [], skipped: [], requested_count: 2 } })
      }),
    )
    const user = userEvent.setup()
    const { router } = renderWithProviders(<OnboardingPage />, { route: '/onboarding', path: '/onboarding' })
    await user.click(screen.getByRole('button', { name: 'Skip for now' }))
    await user.click(await screen.findByRole('button', { name: 'Connect with Person 5' }))
    expect(await screen.findByRole('button', { name: 'Request sent to Person 5' })).toBeDisabled()

    await user.click(screen.getByRole('button', { name: 'Connect with everyone' }))
    await waitFor(() => expect(screen.getByRole('button', { name: 'Request sent to Person 7' })).toBeInTheDocument())
    expect(singles).toEqual(['5'])
    // Only people not yet requested are sent, so nobody is asked twice.
    expect(all).toEqual({ ids: [6, 7] })
    // A fallback suggestion has no invented percentage.
    const fallback = screen.getByRole('button', { name: 'Request sent to Person 7' }).closest('li') as HTMLElement
    expect(within(fallback).queryByText(/% match/)).not.toBeInTheDocument()
    expect(within(fallback).getByText('Active member')).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Continue' }))
    await waitFor(() => expect(router.state.location.pathname).toBe('/'))
  })

  it('offers the feed when there is nobody to suggest', async () => {
    server.use(suggestions([]))
    const user = userEvent.setup()
    renderWithProviders(<OnboardingPage />, { route: '/onboarding' })
    await user.click(screen.getByRole('button', { name: 'Skip for now' }))
    expect(await screen.findByText('No suggestions yet')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Go to your feed' })).toBeInTheDocument()
  })
})
