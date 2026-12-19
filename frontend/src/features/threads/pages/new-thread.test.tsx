import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse } from 'msw'
import { describe, expect, it } from 'vitest'
import { renderWithProviders } from '@/test/render'
import { API, server } from '@/test/server'
import { parseTags } from '../schemas'
import { NewThreadPage } from './new-thread'

const people = [
  { id: 1, user: { id: 7, name: 'Ada Lovelace', username: 'ada', avatar: null } },
  { id: 2, user: { id: 8, name: 'Grace Hopper', username: 'grace', avatar: null } },
]
const serveConnections = (rows = people) =>
  server.use(http.get(`${API}/student/connections/list`, () => HttpResponse.json({ status: 'success', data: rows, total: rows.length, has_more: false, next_cursor: null })))
const created = (id = 42) => HttpResponse.json({ status: 'success', data: { thread: { id, title: 'x', max_members: 10, member_count: 1, created_at: '2026-12-19T10:00:00' }, added_members: [] } }, { status: 201 })

describe('parseTags', () => {
  it('trims, drops blanks and duplicates, and shortens long tags', () => {
    expect(parseTags(' algebra, , Waves,algebra ,WAVES')).toEqual(['algebra', 'Waves'])
    expect(parseTags('x'.repeat(40))).toEqual(['x'.repeat(30)])
  })
})

describe('NewThreadPage', () => {
  it('creates a standalone thread and opens it', async () => {
    serveConnections()
    let body: unknown
    server.use(http.post(`${API}/student/threads/create-standalone`, async ({ request }) => ((body = await request.json()), created(42))))
    const { router } = renderWithProviders(<NewThreadPage />, { route: '/threads/new' })

    await userEvent.type(screen.getByLabelText(/Title/), 'Calculus II exam prep')
    await userEvent.type(screen.getByLabelText(/Tags/), 'calculus, exams')
    await userEvent.click(await screen.findByRole('checkbox', { name: /Ada Lovelace/ }))
    await userEvent.click(screen.getByRole('button', { name: 'Create thread' }))

    await waitFor(() => expect(router.state.location.pathname).toBe('/threads/42'))
    expect(body).toEqual({ title: 'Calculus II exam prep', tags: ['calculus', 'exams'], max_members: 10, requires_approval: true, member_ids: [7] })
  })

  it('attaches the thread to a post when opened with ?postId', async () => {
    serveConnections([])
    let url = ''
    let body: unknown
    server.use(http.post(`${API}/student/threads/create`, async ({ request }) => ((url = request.url), (body = await request.json()), created(5))))
    const { router } = renderWithProviders(<NewThreadPage />, { route: '/threads/new?postId=12' })

    await userEvent.type(screen.getByLabelText(/Title/), 'About that post')
    await userEvent.click(screen.getByRole('button', { name: 'Create thread' }))
    await waitFor(() => expect(router.state.location.pathname).toBe('/threads/5'))
    expect(url).toContain('/student/threads/create')
    expect(body).toMatchObject({ post_id: 12 })
  })

  it('validates before sending anything', async () => {
    serveConnections()
    let posted = 0
    server.use(http.post(`${API}/student/threads/create-standalone`, () => (posted++, created())))
    renderWithProviders(<NewThreadPage />, { route: '/threads/new' })

    await userEvent.type(screen.getByLabelText(/Title/), 'abc')
    await userEvent.clear(screen.getByLabelText(/Maximum members/))
    await userEvent.type(screen.getByLabelText(/Maximum members/), '99')
    await userEvent.type(screen.getByLabelText(/Tags/), 'a,b,c,d,e,f')
    await userEvent.click(screen.getByRole('button', { name: 'Create thread' }))

    expect(await screen.findByText('Use at least 5 characters')).toBeInTheDocument()
    expect(screen.getByText('Choose between 2 and 50')).toBeInTheDocument()
    expect(screen.getByText('Use at most 5 tags')).toBeInTheDocument()
    expect(posted).toBe(0)
  })

  it('refuses more invited people than the thread can hold', async () => {
    serveConnections()
    let posted = 0
    server.use(http.post(`${API}/student/threads/create-standalone`, () => (posted++, created())))
    renderWithProviders(<NewThreadPage />, { route: '/threads/new' })

    await userEvent.type(screen.getByLabelText(/Title/), 'Tiny group')
    await userEvent.clear(screen.getByLabelText(/Maximum members/))
    await userEvent.type(screen.getByLabelText(/Maximum members/), '2')
    await userEvent.click(await screen.findByRole('checkbox', { name: /Ada Lovelace/ }))
    await userEvent.click(screen.getByRole('checkbox', { name: /Grace Hopper/ }))
    await userEvent.click(screen.getByRole('button', { name: 'Create thread' }))

    expect(await screen.findByText('You invited more people than the thread can hold')).toBeInTheDocument()
    expect(posted).toBe(0)
  })

  it('shows the server message (such as the weekly limit) and stays on the form', async () => {
    serveConnections()
    server.use(http.post(`${API}/student/threads/create-standalone`, () => HttpResponse.json({ status: 'error', message: 'You can create at most 3 threads per week' }, { status: 429 })))
    const { router } = renderWithProviders(<NewThreadPage />, { route: '/threads/new' })

    await userEvent.type(screen.getByLabelText(/Title/), 'Another group')
    await userEvent.click(screen.getByRole('button', { name: 'Create thread' }))

    expect(await screen.findByText('You can create at most 3 threads per week')).toBeInTheDocument()
    expect(router.state.location.pathname).toBe('/threads/new')
    expect(screen.getByLabelText(/Title/)).toHaveValue('Another group')
  })

  it('still lets you create a thread when the connections fail to load', async () => {
    server.use(
      http.get(`${API}/student/connections/list`, () => HttpResponse.json({ status: 'error', message: 'down' }, { status: 500 })),
      http.post(`${API}/student/threads/create-standalone`, () => created(9)),
    )
    const { router } = renderWithProviders(<NewThreadPage />, { route: '/threads/new' })
    expect(await screen.findByText(/Couldn't load your connections/)).toBeInTheDocument()
    await userEvent.type(screen.getByLabelText(/Title/), 'No connections thread')
    await userEvent.click(screen.getByRole('button', { name: 'Create thread' }))
    await waitFor(() => expect(router.state.location.pathname).toBe('/threads/9'))
  })
})
