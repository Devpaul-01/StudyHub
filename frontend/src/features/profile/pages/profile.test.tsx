import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse } from 'msw'
import { beforeEach, describe, expect, it } from 'vitest'
import { API, server } from '@/test/server'
import { makeUser, renderWithProviders } from '@/test/render'
import type { PublicProfile } from '../types'
import { MyProfilePage, ProfilePage } from './profile'

const publicProfile = (over: Partial<PublicProfile> = {}): { data: PublicProfile; status: 'success' } => ({
  status: 'success',
  data: {
    type: 'public',
    user: {
      id: 2, username: 'bob_math', name: 'Bob Smith', bio: 'Studying Mathematics.', avatar: null, department: 'Mathematics',
      class_level: '200 Level', reputation: 120, reputation_level: 'Contributor', login_streak: 4,
      joined_at: '2026-12-18T11:51:08', last_active: '2026-12-18T11:51:08', active_status: true,
    },
    stats: { total_posts: 2, total_comments: 3, total_threads: 1, total_helpful: 5 },
    badges: [{ id: 1, name: 'First Post', description: 'Wrote a post', icon: '✍', rarity: 'common', earned_at: '2026-12-01T00:00:00', is_featured: false }],
    recent_posts: [
      { id: 11, title: 'Eigenvalues explained', post_type: 'question', likes_count: 2, comments_count: 1, posted_at: '2026-12-17T00:00:00', is_solved: false, is_pinned: true },
      { id: 12, title: 'Calculus study group', post_type: 'discussion', likes_count: 0, comments_count: 0, posted_at: '2026-12-16T00:00:00', is_solved: false, is_pinned: false },
    ],
    active_threads: [{ id: 5, title: 'Calc II finals', member_count: 3, is_creator: false, last_activity: '2026-12-17T00:00:00' }],
    skills: ['Python', 'Linear algebra'],
    learning_goals: ['Pass Calc II'],
    connection_status: 'none',
    is_own_profile: false,
    ...over,
  },
})

/** ConnectButton (from the connections feature) asks for the relationship with the person shown. */
const relationship = (state: string) =>
  http.post(`${API}/student/connections/status`, () => HttpResponse.json({ status: 'success', data: { statuses: { '2': { state } } } }))

beforeEach(() => server.use(relationship('none')))

const renderProfile = (username = 'bob_math', user = makeUser()) =>
  renderWithProviders(<ProfilePage />, { route: `/u/${username}`, path: '/u/:username', user })

describe('ProfilePage', () => {
  it('shows another student’s public profile', async () => {
    server.use(http.get(`${API}/student/profile/bob_math`, () => HttpResponse.json(publicProfile())))
    renderProfile()

    expect(await screen.findByRole('heading', { level: 1, name: 'Bob Smith' })).toBeInTheDocument()
    expect(screen.getByText(/@bob_math/)).toBeInTheDocument()
    expect(screen.getByText('Contributor')).toBeInTheDocument()
    expect(screen.getByText('4-day streak')).toBeInTheDocument()
    expect(screen.getByText('Python')).toBeInTheDocument()
    expect(screen.getByText('First Post')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: /Eigenvalues explained/ })).toHaveAttribute('href', '/posts/11')
    expect(screen.getByRole('link', { name: 'Calc II finals' })).toHaveAttribute('href', '/threads/5')
    // someone else's profile has no edit or pin controls, only connect and message
    expect(await screen.findByRole('button', { name: /connect/i })).toBeInTheDocument()
    expect(screen.queryByRole('link', { name: /edit profile/i })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /pin/i })).not.toBeInTheDocument()
    expect(screen.getByRole('link', { name: /message/i })).toHaveAttribute('href', '/messages/2')
    expect(document.title).toContain('Bob Smith')
  })

  it('shows empty sections instead of blank areas', async () => {
    server.use(http.get(`${API}/student/profile/bob_math`, () => HttpResponse.json(publicProfile({ skills: [], learning_goals: [], badges: [], recent_posts: [], active_threads: [] }))))
    renderProfile()

    expect(await screen.findByText('No skills listed.')).toBeInTheDocument()
    expect(screen.getByText('No badges earned yet.')).toBeInTheDocument()
    expect(screen.getByText('No posts yet.')).toBeInTheDocument()
    expect(screen.getByText('Not in any threads yet.')).toBeInTheDocument()
  })

  it('hides activity details the owner keeps private', async () => {
    const base = publicProfile()
    server.use(http.get(`${API}/student/profile/bob_math`, () => HttpResponse.json(publicProfile({ user: { ...base.data.user, login_streak: null, last_active: null } }))))
    renderProfile()

    await screen.findByRole('heading', { level: 1, name: 'Bob Smith' })
    expect(screen.queryByText(/streak/i)).not.toBeInTheDocument()
    expect(screen.getByText(/^Joined /)).not.toHaveTextContent(/active/i)
  })

  it('shows the short private view and no stats', async () => {
    server.use(
      http.get(`${API}/student/profile/bob_math`, () =>
        HttpResponse.json({
          status: 'success',
          data: {
            type: 'private',
            user: { id: 2, username: 'bob_math', name: 'Bob Smith', avatar: null, department: 'Mathematics', class_level: '200 Level', pinned_posts: [{ id: 11, title: 'Pinned intro', post_type: 'discussion', posted_at: '2026-12-17T00:00:00' }] },
            privacy: { is_private: true, message: 'This profile is private. Connect to view details.' },
            connection_status: 'none',
            last_active: null,
            is_own_profile: false,
          },
        }),
      ),
    )
    renderProfile()

    expect(await screen.findByText('This profile is private. Connect to view details.')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: /Pinned intro/ })).toBeInTheDocument()
    expect(screen.queryByText('Comments')).not.toBeInTheDocument()
  })

  it('says so when the profile does not exist', async () => {
    server.use(http.get(`${API}/student/profile/ghost`, () => HttpResponse.json({ status: 'error', message: 'User not found' }, { status: 404 })))
    renderProfile('ghost')

    expect(await screen.findByText('Not found')).toBeInTheDocument()
    expect(screen.getByText('User not found')).toBeInTheDocument()
  })

  it('offers a retry when the server fails', async () => {
    let calls = 0
    server.use(
      http.get(`${API}/student/profile/bob_math`, () => {
        calls += 1
        return calls === 1 ? HttpResponse.json({ status: 'error', message: 'boom' }, { status: 500 }) : HttpResponse.json(publicProfile())
      }),
    )
    renderProfile()

    const retry = await screen.findByRole('button', { name: /try again|retry/i })
    await userEvent.click(retry)
    expect(await screen.findByRole('heading', { level: 1, name: 'Bob Smith' })).toBeInTheDocument()
  })
})

describe('own profile', () => {
  const own = (over: Partial<PublicProfile> = {}) => {
    const base = publicProfile()
    return publicProfile({ is_own_profile: true, user: { ...base.data.user, username: 'alice_codes', name: 'Alice Codes', id: 1 }, ...over })
  }

  it('loads the signed-in user’s profile with an edit link', async () => {
    server.use(http.get(`${API}/student/profile/alice_codes`, () => HttpResponse.json(own())))
    renderWithProviders(<MyProfilePage />, { route: '/profile', path: '/profile' })

    expect(await screen.findByRole('heading', { level: 1, name: 'Alice Codes' })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: /edit profile/i })).toHaveAttribute('href', '/settings')
    expect(screen.queryByRole('link', { name: /message/i })).not.toBeInTheDocument()
  })

  it('pins and unpins posts, then refreshes', async () => {
    const calls: string[] = []
    let pinned = true
    server.use(
      http.get(`${API}/student/profile/alice_codes`, () => {
        const p = own()
        p.data.recent_posts[0]!.is_pinned = pinned
        return HttpResponse.json(p)
      }),
      http.post(`${API}/student/profile/unpin-post/:id`, ({ params }) => {
        calls.push(`unpin ${String(params.id)}`)
        pinned = false
        return HttpResponse.json({ status: 'success' })
      }),
    )
    renderWithProviders(<MyProfilePage />, { route: '/profile', path: '/profile' })

    await userEvent.click(await screen.findByRole('button', { name: 'Unpin Eigenvalues explained' }))
    expect(calls).toEqual(['unpin 11'])
    expect(await screen.findByRole('button', { name: 'Pin Eigenvalues explained' })).toBeInTheDocument()
  })

  it('keeps the control usable when pinning is rejected', async () => {
    server.use(
      http.get(`${API}/student/profile/alice_codes`, () => HttpResponse.json(own())),
      http.post(`${API}/student/profile/pin-post/:id`, () => HttpResponse.json({ status: 'error', message: 'You can’t pin more than 5 posts' }, { status: 400 })),
    )
    renderWithProviders(<MyProfilePage />, { route: '/profile', path: '/profile' })

    const pin = await screen.findByRole('button', { name: 'Pin Calculus study group' })
    await userEvent.click(pin)
    await waitFor(() => expect(screen.getByRole('button', { name: 'Pin Calculus study group' })).toBeEnabled())
  })

  it('asks for a username when the account has none', () => {
    renderWithProviders(<MyProfilePage />, { route: '/profile', path: '/profile', user: makeUser({ username: null }) })
    expect(screen.getByText('Choose a username first')).toBeInTheDocument()
  })
})
