import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse } from 'msw'
import { describe, expect, it } from 'vitest'
import { API, server } from '@/test/server'
import { makeUser, renderWithProviders } from '@/test/render'
import type { Assignment, FeedItem, Submission } from '../types'
import { HomeworkPage } from './homework'

const ok = (data: unknown) => HttpResponse.json({ status: 'success', data })
const person = { id: 2, username: 'bob_math', name: 'Bob Smith', avatar: null }

const assignment = (over: Partial<Assignment> = {}): Assignment => ({
  id: 1, title: 'Calculus Set 5', subject: 'Calculus', description: 'Chapter 5', due_date: '2099-12-20T08:00:00', difficulty: 'hard', resources: [],
  status: 'not_started', priority_score: 10, estimated_hours: 3, time_spent_minutes: 0, hours_until_due: 20, is_overdue: false, urgency_level: 'urgent',
  created_at: '2026-12-18T00:00:00', completed_at: null, is_shared: false, help_requests_count: 0, ...over,
})
const page = (assignments: Assignment[], extra: object = {}) =>
  ok({ assignments, total: assignments.length, next_cursor: null, has_more: false, suggestions: [], stats: { not_started: 1, in_progress: 0, completed: 0, overdue: 0, shared_for_help: 0 }, ...extra })

const feedItem = (over: Partial<FeedItem> = {}): FeedItem => ({
  id: 7, title: 'Linear algebra quiz', subject: 'Math', description: 'Help with eigenvalues', difficulty: 'medium', due_date: '2099-12-20T08:00:00', estimated_hours: 2,
  hours_until_due: 30, is_overdue: false, urgency_level: 'soon', priority_score: 5, student: person, help_count: 1, already_helping: false, my_help_status: null, my_submission_id: null,
  created_at: '2026-12-18T00:00:00', ...over,
})

const submission = (over: Partial<Submission> = {}): Submission => ({
  id: 5, title: 'Linear algebra quiz', subject: 'Math', description: 'Help with eigenvalues', difficulty: 'medium', status: 'pending',
  requester: person, helper: { id: 1, username: 'alice_codes', name: 'Alice Codes', avatar: null },
  solution: { text: null, resources: [], submitted_at: null }, feedback: { text: null, resources: [], given_at: null },
  assignment: { id: 7, due_date: '2099-12-20T08:00:00', status: 'in_progress' }, created_at: '2026-12-18T00:00:00', i_am_requester: false, i_am_helper: true, ...over,
})

const renderAt = (url: string) => renderWithProviders(<HomeworkPage />, { route: url, path: '/homework', user: makeUser({ id: 1, name: 'Alice Codes', username: 'alice_codes' }) })

describe('My work', () => {
  it('lists assignments with urgency and loads more with the server cursor', async () => {
    const cursors: (string | null)[] = []
    server.use(
      http.get(`${API}/student/assignments`, ({ request }) => {
        const cursor = new URL(request.url).searchParams.get('cursor')
        cursors.push(cursor)
        return cursor ? page([assignment({ id: 2, title: 'Chem lab report' })]) : page([assignment()], { next_cursor: '1', has_more: true })
      }),
    )
    renderAt('/homework')

    expect(await screen.findByText('Calculus Set 5')).toBeInTheDocument()
    expect(screen.getByText('Due within a day')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Load more' }))
    expect(await screen.findByText('Chem lab report')).toBeInTheDocument()
    expect(cursors).toEqual([null, '1'])
    expect(screen.queryByRole('button', { name: 'Load more' })).not.toBeInTheDocument()
  })

  it('shows an empty state with a way to add the first assignment', async () => {
    server.use(http.get(`${API}/student/assignments`, () => page([])))
    renderAt('/homework')
    expect(await screen.findByText('No assignments yet')).toBeInTheDocument()
  })

  it('sends the status filter the person picks', async () => {
    const seen: string[] = []
    server.use(http.get(`${API}/student/assignments`, ({ request }) => { seen.push(new URL(request.url).searchParams.get('status') ?? ''); return page([]) }))
    renderAt('/homework')
    await screen.findByText('No assignments yet')
    await userEvent.click(screen.getByRole('combobox', { name: 'Show' }))
    await userEvent.click(await screen.findByRole('option', { name: 'Completed' }))
    await waitFor(() => expect(seen).toContain('completed'))
  })

  it('creates an assignment with a UTC due date and the share flag', async () => {
    let body: Record<string, unknown> | undefined
    server.use(
      http.get(`${API}/student/assignments`, () => page([])),
      http.post(`${API}/student/assignments`, async ({ request }) => { body = (await request.json()) as Record<string, unknown>; return ok({ id: 9, title: 'x', is_shared: true }) }),
    )
    renderAt('/homework')
    await userEvent.click((await screen.findAllByRole('button', { name: /new assignment/i }))[0]!)
    const dialog = await screen.findByRole('dialog')
    await userEvent.type(within(dialog).getByLabelText(/title/i), 'Physics problem set')
    await userEvent.type(within(dialog).getByLabelText(/subject/i), 'Physics')
    await userEvent.type(within(dialog).getByLabelText(/due/i), '2099-12-20T08:00')
    await userEvent.click(within(dialog).getByRole('checkbox', { name: /ask my connections/i }))
    await userEvent.click(within(dialog).getByRole('button', { name: 'Add assignment' }))

    await waitFor(() => expect(body).toBeDefined())
    expect(body).toMatchObject({ title: 'Physics problem set', subject: 'Physics', difficulty: 'medium', share_for_help: true, estimated_hours: null })
    expect(body?.due_date).toBe(new Date('2099-12-20T08:00').toISOString())
  })

  it('does not send an assignment without a title or with a past date', async () => {
    let called = false
    server.use(http.get(`${API}/student/assignments`, () => page([])), http.post(`${API}/student/assignments`, () => ((called = true), ok({}))))
    renderAt('/homework')
    await userEvent.click((await screen.findAllByRole('button', { name: /new assignment/i }))[0]!)
    const dialog = await screen.findByRole('dialog')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Add assignment' }))
    expect(await within(dialog).findByText('Give the assignment a title')).toBeInTheDocument()
    expect(within(dialog).getByText('Choose a due date')).toBeInTheDocument()

    await userEvent.type(within(dialog).getByLabelText(/title/i), 'Late')
    await userEvent.type(within(dialog).getByLabelText(/due/i), '2001-01-01T08:00')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Add assignment' }))
    expect(await within(dialog).findByText('Choose a time in the future')).toBeInTheDocument()
    expect(called).toBe(false)
  })

  it('starts and completes an assignment through the quick actions', async () => {
    const actions: string[] = []
    server.use(
      http.get(`${API}/student/assignments`, () => page([assignment()])),
      http.post(`${API}/student/assignments/:id/quick-actions`, async ({ request, params }) => {
        actions.push(`${String(params.id)}:${((await request.json()) as { action: string }).action}`)
        return ok({ status: 'in_progress' })
      }),
    )
    renderAt('/homework')
    await userEvent.click(await screen.findByRole('button', { name: /start/i }))
    await userEvent.click(screen.getByRole('button', { name: /mark complete/i }))
    await waitFor(() => expect(actions).toEqual(['1:start_working', '1:mark_complete']))
  })

  it('asks before deleting', async () => {
    let deleted = false
    server.use(
      http.get(`${API}/student/assignments`, () => page([assignment()])),
      http.delete(`${API}/student/assignments/1`, () => ((deleted = true), ok({}))),
    )
    renderAt('/homework')
    await userEvent.click(await screen.findByRole('button', { name: /more actions for calculus set 5/i }))
    await userEvent.click(await screen.findByRole('menuitem', { name: /delete/i }))
    expect(deleted).toBe(false)
    const confirm = await screen.findByRole('alertdialog')
    await userEvent.click(within(confirm).getByRole('button', { name: 'Delete' }))
    await waitFor(() => expect(deleted).toBe(true))
  })

  it('shows who offered to help on a shared assignment', async () => {
    server.use(
      http.get(`${API}/student/assignments`, () => page([assignment({ is_shared: true, help_requests_count: 1 })])),
      http.get(`${API}/student/homework/1/helpers`, () => ok({
        assignment: { id: 1, title: 'Calculus Set 5', subject: 'Calculus', difficulty: 'hard', due_date: null, status: 'not_started', is_shared_for_help: true },
        helpers: [{ id: 5, helper: person, status: 'submitted', created_at: '2026-12-18T00:00:00', submitted_at: null, feedback_at: null, has_solution: true, has_feedback: false, is_marked_helpful: false, reaction_type: null, response_time_seconds: null }],
        total_helpers: 1,
      })),
      http.get(`${API}/student/homework/submission/5`, () => ok(submission({ i_am_requester: true, i_am_helper: false, status: 'submitted' }))),
    )
    renderAt('/homework')
    await userEvent.click(await screen.findByRole('button', { name: /more actions/i }))
    await userEvent.click(await screen.findByRole('menuitem', { name: /see helpers/i }))
    const dialog = await screen.findByRole('dialog', { name: 'Helpers' })
    expect(await within(dialog).findByRole('link', { name: 'Bob Smith' })).toBeInTheDocument()
    await userEvent.click(within(dialog).getByRole('button', { name: 'Open' }))
    expect(await screen.findByRole('dialog', { name: /linear algebra quiz/i })).toBeInTheDocument()
  })
})

describe('Help feed', () => {
  it('lists requests and offering help opens the new help request', async () => {
    let offered = 0
    server.use(
      http.get(`${API}/student/homework/feed`, () => ok({ homework: [feedItem()], total: 1, next_cursor: null, has_more: false, available_subjects: ['Math'] })),
      http.post(`${API}/student/homework/7/offer-help`, () => { offered += 1; return HttpResponse.json({ status: 'success', data: { submission_id: 5, assignment: { id: 7 } } }, { status: 201 }) }),
      http.get(`${API}/student/homework/submission/5`, () => ok(submission())),
    )
    renderAt('/homework?tab=feed')

    expect(await screen.findByText('Linear algebra quiz')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Bob Smith' })).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Offer to help' }))
    expect(await screen.findByRole('dialog', { name: /linear algebra quiz/i })).toBeInTheDocument()
    expect(offered).toBe(1)
  })

  it('shows Open instead of Offer when already helping', async () => {
    server.use(http.get(`${API}/student/homework/feed`, () => ok({ homework: [feedItem({ already_helping: true, my_help_status: 'pending', my_submission_id: 5 })], total: 1, next_cursor: null, has_more: false, available_subjects: [] })))
    renderAt('/homework?tab=feed')
    expect(await screen.findByRole('button', { name: 'Open' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Offer to help' })).not.toBeInTheDocument()
  })

  it('explains an empty feed using the server message', async () => {
    server.use(http.get(`${API}/student/homework/feed`, () => ok({ homework: [], total: 0, next_cursor: null, has_more: false, message: 'Connect with other students to see their homework requests' })))
    renderAt('/homework?tab=feed')
    expect(await screen.findByText('No one needs help right now')).toBeInTheDocument()
    expect(screen.getByText('Connect with other students to see their homework requests')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Find connections' })).toHaveAttribute('href', '/connections')
  })
})

describe('Submissions', () => {
  it('lets the helper send a solution, and requires some text', async () => {
    let body: unknown
    server.use(
      http.get(`${API}/student/homework/submission/5`, () => ok(submission())),
      http.post(`${API}/student/homework/submission/5/submit-solution`, async ({ request }) => { body = await request.json(); return ok({ status: 'submitted' }) }),
    )
    renderAt('/homework?tab=helping&submission=5')
    const dialog = await screen.findByRole('dialog', { name: /linear algebra quiz/i })
    await userEvent.click(await within(dialog).findByRole('button', { name: 'Send solution' }))
    expect(await within(dialog).findByText('Write your solution first.')).toBeInTheDocument()
    expect(body).toBeUndefined()

    await userEvent.type(within(dialog).getByLabelText(/your solution/i), 'Use the characteristic polynomial.')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Send solution' }))
    await waitFor(() => expect(body).toEqual({ solution_text: 'Use the characteristic polynomial.' }))
  })

  it('lets the requester review a solution and send feedback with a reaction', async () => {
    let body: unknown
    server.use(
      http.get(`${API}/student/homework/submission/5`, () => ok(submission({ i_am_requester: true, i_am_helper: false, status: 'submitted', solution: { text: 'Use the characteristic polynomial.', resources: [], submitted_at: '2026-12-18T10:00:00' } }))),
      http.post(`${API}/student/homework/submission/5/give-feedback`, async ({ request }) => { body = await request.json(); return ok({}) }),
    )
    renderAt('/homework?tab=requests&submission=5')
    const dialog = await screen.findByRole('dialog', { name: /linear algebra quiz/i })
    expect(await within(dialog).findByText('Use the characteristic polynomial.')).toBeInTheDocument()
    await userEvent.type(within(dialog).getByLabelText(/feedback for your helper/i), 'Clear, thanks!')
    await userEvent.click(within(dialog).getByRole('combobox', { name: /reaction/i }))
    await userEvent.click(await screen.findByRole('option', { name: 'Mind blown' }))
    await userEvent.click(within(dialog).getByRole('button', { name: 'Send feedback' }))
    await waitFor(() => expect(body).toEqual({ feedback_text: 'Clear, thanks!', mark_complete: true, reaction_type: 'mindblown' }))
  })

  it('does not let a requester send feedback before a solution exists', async () => {
    server.use(http.get(`${API}/student/homework/submission/5`, () => ok(submission({ i_am_requester: true, i_am_helper: false, status: 'pending' }))))
    renderAt('/homework?submission=5')
    const dialog = await screen.findByRole('dialog', { name: /linear algebra quiz/i })
    expect(await within(dialog).findByText(/waiting for alice codes/i)).toBeInTheDocument()
    expect(within(dialog).queryByRole('button', { name: 'Send feedback' })).not.toBeInTheDocument()
  })

  it('only lets a helper stop helping while the request is pending', async () => {
    server.use(http.get(`${API}/student/homework/submission/5`, () => ok(submission({ status: 'submitted', solution: { text: 'done', resources: [], submitted_at: '2026-12-18T10:00:00' } }))))
    renderAt('/homework?submission=5')
    const dialog = await screen.findByRole('dialog', { name: /linear algebra quiz/i })
    await within(dialog).findByRole('region', { name: 'Solution' })
    expect(within(dialog).queryByRole('button', { name: /stop helping/i })).not.toBeInTheDocument()
  })

  it('cancels a help request after confirmation', async () => {
    let cancelled = false
    server.use(
      http.get(`${API}/student/homework/submission/5`, () => ok(submission())),
      http.delete(`${API}/student/homework/submission/5/cancel`, () => ((cancelled = true), ok({}))),
    )
    renderAt('/homework?submission=5')
    const dialog = await screen.findByRole('dialog', { name: /linear algebra quiz/i })
    await userEvent.click(await within(dialog).findByRole('button', { name: 'Stop helping' }))
    const confirm = await screen.findByRole('alertdialog')
    expect(cancelled).toBe(false)
    await userEvent.click(within(confirm).getByRole('button', { name: 'Stop helping' }))
    await waitFor(() => expect(cancelled).toBe(true))
  })

  it('says so when the submission is not yours', async () => {
    server.use(http.get(`${API}/student/homework/submission/5`, () => HttpResponse.json({ status: 'error', message: 'Not authorized' }, { status: 403 })))
    renderAt('/homework?submission=5')
    expect((await screen.findAllByText(/not authorized|don.t have access|permission/i)).length).toBeGreaterThan(0)
    expect(screen.queryByRole('button', { name: /send|cancel this|stop helping/i })).not.toBeInTheDocument()
  })
})

describe('Insights', () => {
  it('shows streak, numbers, charts and champions', async () => {
    server.use(
      http.get(`${API}/student/homework/my-streak`, () => ok({ current_streak: 3, longest_streak: 7, last_updated: null, streak_at_risk: true, helped_today: false })),
      http.get(`${API}/student/homework/stats`, () => ok({ my_assignments: { total: 4, not_started: 1, in_progress: 1, completed: 2, shared_for_help: 1, overdue: 0 }, help_received: { total: 1, pending: 0, submitted: 1, reviewed: 0, completed: 0 }, help_given: { total: 2, pending: 0, submitted: 0, reviewed: 0, completed: 2 }, subjects: { my_subjects: [], helping_with: [] } })),
      http.get(`${API}/student/homework/stats/charts`, () => ok({ daily_activity: [{ day: 'Mon', helps_given: 2, assignments_created: 1 }], subject_completion: [{ subject: 'Math', total: 2, completed: 2, rate: 100 }], reactions_received: [{ reaction: 'Thanks 🙏', count: 2 }], response_time: { average: '5m', fastest: '2m', total_timed: 2 } })),
      http.get(`${API}/student/homework/champions`, () => ok({ champions: { subject_champions: [], most_helpful: { user: { id: 2, name: 'Bob Smith', avatar: null, username: 'bob_math' }, subject: null, help_count: 4, is_you: false }, fastest_helper: null }, week_start: '2026-12-14', week_end: '2026-12-20', your_progress: { total_helps: 1, by_subject: {} } })),
    )
    renderAt('/homework?tab=insights')
    expect(await screen.findByText('3 days')).toBeInTheDocument()
    expect(screen.getByText('Help someone today to keep it going')).toBeInTheDocument()
    expect(await screen.findByText(/Average response 5m/)).toBeInTheDocument()
    expect(screen.getByText('2/2')).toBeInTheDocument()
    expect(await screen.findByRole('link', { name: 'Bob Smith' })).toBeInTheDocument()
  })
})

describe('Tabs', () => {
  it('falls back to My work for an unknown tab', async () => {
    server.use(http.get(`${API}/student/assignments`, () => page([assignment()])))
    renderAt('/homework?tab=nonsense')
    expect(await screen.findByText('Calculus Set 5')).toBeInTheDocument()
  })
})
