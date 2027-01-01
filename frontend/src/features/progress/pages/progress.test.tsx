import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse } from 'msw'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { API, server } from '@/test/server'
import { makeUser, renderWithProviders } from '@/test/render'
import { AnalyticsPage } from './analytics'
import { BadgesPage } from './badges'
import { LeaderboardPage } from './leaderboard'
import { ReputationPage } from './reputation'

const S = `${API}/student`
const ok = (data: unknown) => HttpResponse.json({ status: 'success', data })
const level = { name: 'Learner', icon: '📚' }
const person = (id: number, name: string, username = name.toLowerCase().replace(' ', '_')) => ({ id, name, username, avatar: null, department: 'Computer Science', class_level: '300L' })
const entry = (rank: number, id: number, name: string, over: object = {}) => ({
  rank, rank_change: null, is_you: false, score: 120 - rank, connection_status: null, user: person(id, name), reputation: { total: 120, level },
  stats: { total_helpful: 0, total_helps_given: 0, total_posts: 0 }, streaks: { help_streak_current: 0, login_streak: 0 }, ...over,
})
const render = (ui: React.ReactElement, url: string, path: string) => renderWithProviders(ui, { route: url, path, user: makeUser({ id: 1 }) })

describe('Leaderboard', () => {
  const lbBase = () => server.use(
    http.get(`${S}/leaderboard/stats`, () => ok({ total_students: 2, active_this_week: 1, avg_reputation: 120, week_rep_earned: 30, top_department: null, top_gainer_this_week: null, top_scorer_all_time: null })),
    http.get(`${S}/leaderboard/filters`, () => ok({ departments: ['Computer Science', 'Mathematics'], periods: [{ key: 'daily', label: 'Today', description: '' }, { key: 'weekly', label: 'This Week', description: '' }, { key: 'monthly', label: 'This Month', description: '' }, { key: 'all_time', label: 'All Time', description: '' }], your_department: 'Computer Science' })),
  )
  const board = (entries: object[], extra: object = {}) => ({ leaderboard: entries, pagination: { page: 1, limit: 20, total: entries.length, has_more: false }, period: 'all_time', your_position: { rank: 1, score: 119, percentile: 100, total_users: 2 }, ...extra })

  it('shows the board, marks you, and shows rank movement on the all-time board', async () => {
    lbBase()
    server.use(http.get(`${S}/leaderboard/global`, () => ok(board([entry(1, 1, 'Alice Johnson', { is_you: true, rank_change: 2 }), entry(2, 2, 'Bob Smith', { rank_change: -1 })]))))
    render(<LeaderboardPage />, '/leaderboard', '/leaderboard')

    const table = await screen.findByRole('table', { name: 'Leaderboard' })
    const rows = within(table).getAllByRole('row')
    expect(rows[1]).toHaveAttribute('aria-current', 'true')
    expect(within(rows[1]!).getByLabelText('Up 2')).toBeInTheDocument()
    expect(within(rows[2]!).getByLabelText('Down 1')).toBeInTheDocument()
    expect(within(table).getByRole('link', { name: 'Bob Smith' })).toHaveAttribute('href', '/u/bob_smith')
    expect(screen.getByText('Students')).toBeInTheDocument()
  })

  it('loads the next page and passes the period and department to the server', async () => {
    lbBase()
    const seen: string[] = []
    server.use(
      http.get(`${S}/leaderboard/global`, ({ request }) => {
        const u = new URL(request.url)
        seen.push(`${u.searchParams.get('period')}|${u.searchParams.get('department') ?? ''}|${u.searchParams.get('page')}`)
        const page = Number(u.searchParams.get('page'))
        return ok(board([entry(page, page, `Student ${page}`)], { pagination: { page, limit: 20, total: 2, has_more: page === 1 } }))
      }),
    )
    render(<LeaderboardPage />, '/leaderboard?period=weekly&department=Mathematics', '/leaderboard')

    await screen.findByText('Student 1')
    await userEvent.click(screen.getByRole('button', { name: 'Load more' }))
    await screen.findByText('Student 2')
    expect(seen).toEqual(['weekly|Mathematics|1', 'weekly|Mathematics|2'])
    // movement is only meaningful on the all-time, all-department board
    expect(screen.queryByLabelText(/^(Up|Down) /)).not.toBeInTheDocument()
  })

  it('explains an empty board and a connections board with nobody on it', async () => {
    lbBase()
    server.use(
      http.get(`${S}/leaderboard/global`, () => ok(board([]))),
      http.get(`${S}/leaderboard/connections`, () => ok({ leaderboard: [entry(1, 1, 'Alice Johnson', { is_you: true })], period: 'all_time', total_friends: 0, your_rank: 1 })),
    )
    render(<LeaderboardPage />, '/leaderboard', '/leaderboard')
    expect(await screen.findByText('No one on the board yet')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('tab', { name: 'Connections' }))
    expect(await screen.findByText('Connect with classmates to compare')).toBeInTheDocument()
  })

  it('shows your score: position, rank history, nearby, rising stars and the breakdown', async () => {
    lbBase()
    server.use(
      http.get(`${S}/leaderboard/me`, () => ok({ period: 'weekly', score: { all_time: 120 }, rank: { global: 1, department: 1, department_name: 'Computer Science', percentile: 100, total_users: 2, change: null }, level: { current: { name: 'Learner', icon: '📚', min: 51, max: 200 }, points_to_next: 81, progress_pct: 46 } })),
      http.get(`${S}/leaderboard/rank-history`, () => ok({ history: [], weeks_back: 8 })),
      http.get(`${S}/leaderboard/nearby`, () => ok({ nearby: [entry(1, 1, 'Alice Johnson', { is_you: true })], period: 'weekly', your_rank: 1, your_score: 0 })),
      http.get(`${S}/leaderboard/rising`, () => ok({ rising_stars: [{ rank: 1, weekly_gain: 30, is_you: false, user: person(2, 'Bob Smith'), reputation: { total: 50, level }, streaks: { help_streak_current: 0, login_streak: 0 } }], period_days: 7, department: null })),
      http.get(`${S}/leaderboard/breakdown`, () => ok({ period: 'weekly', total_period_score: 30, total_positive: 32, total_negative: -2, all_time_rep: 120, by_action: { post_liked: { count: 3, total_points: 15 }, daily_login: { count: 2, total_points: 4 } }, recent_events: [], level: { name: 'Learner', icon: '📚', min: 51, max: 200 }, streaks: { login_streak: 0, help_streak_current: 0, help_streak_longest: 0 }, consistency_note: 'Log in daily for a bonus.', scoring_tips: ['Answer questions'] })),
    )
    render(<LeaderboardPage />, '/leaderboard?scope=score', '/leaderboard')

    expect(await screen.findByText('#1')).toBeInTheDocument()
    expect(screen.getByText('81 points to the next level')).toBeInTheDocument()
    expect(screen.getByRole('progressbar', { name: 'Progress to the next level' })).toHaveAttribute('aria-valuenow', '46')
    expect(await screen.findByText(/after the first weekly snapshot/)).toBeInTheDocument()
    expect(await screen.findByText('+30')).toBeInTheDocument()
    expect(await screen.findByText('Post liked')).toBeInTheDocument()
    expect(screen.getByText('Answer questions')).toBeInTheDocument()
  })

  it('offers a retry when the board fails', async () => {
    lbBase()
    let calls = 0
    server.use(http.get(`${S}/leaderboard/global`, () => (++calls === 1 ? HttpResponse.json({ status: 'error', message: 'x' }, { status: 500 }) : ok(board([entry(1, 1, 'Alice Johnson')])))))
    render(<LeaderboardPage />, '/leaderboard', '/leaderboard')
    await userEvent.click(await screen.findByRole('button', { name: /try again|retry/i }))
    expect(await screen.findByText('Alice Johnson')).toBeInTheDocument()
  })
})

describe('Badges', () => {
  const badge = (id: number, name: string, over: object = {}) => ({ id, name, description: `${name} description`, icon: '🏅', category: 'engagement', rarity: 'common', ...over })
  const earned = (id: number, name: string, featured = false) => ({ ...badge(id, name), earned_at: '2026-12-01T00:00:00', is_featured: featured })
  const mine = (badges: ReturnType<typeof earned>[]) => ({ badges, featured: badges.filter((b) => b.is_featured), by_rarity: {}, total_earned: badges.length })

  it('features and unfeatures with an explicit state, and stops at three', async () => {
    const bodies: unknown[] = []
    server.use(
      http.get(`${S}/badges/my-badges`, () => ok(mine([earned(1, 'First Post', true), earned(2, 'Helper', true), earned(3, 'Streaker', true), earned(4, 'Explorer')]))),
      http.post(`${S}/badges/feature/:id`, async ({ request }) => { bodies.push(await request.json()); return ok({ is_featured: false }) }),
    )
    render(<BadgesPage />, '/badges', '/badges')

    expect(await screen.findByText('4 earned · 3/3 featured on your profile')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Feature Explorer' })).toBeDisabled()
    await userEvent.click(screen.getByRole('button', { name: 'Unfeature Helper' }))
    await waitFor(() => expect(bodies).toEqual([{ featured: false }]))
  })

  it('says what a manual badge check found, including nothing', async () => {
    let n = 0
    server.use(
      http.get(`${S}/badges/my-badges`, () => ok(mine([earned(1, 'First Post')]))),
      http.post(`${S}/badges/check-all`, () => (++n === 1 ? HttpResponse.json({ status: 'success', message: 'No new badges earned' }) : HttpResponse.json({ status: 'success', message: 'Earned 1 new badge(s)!', data: { badges: [{ name: 'Helper', icon: '🤝', rarity: 'rare' }] } }, { status: 201 }))),
    )
    render(<BadgesPage />, '/badges', '/badges')
    await userEvent.click(await screen.findByRole('button', { name: 'Check for new badges' }))
    expect(await screen.findByText('No new badges yet. Keep going.')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Check for new badges' }))
    expect(await screen.findByText('You earned: Helper.')).toBeInTheDocument()
  })

  it('shows an empty state for a student with no badges', async () => {
    server.use(http.get(`${S}/badges/my-badges`, () => ok(mine([]))))
    render(<BadgesPage />, '/badges', '/badges')
    expect(await screen.findByText('No badges yet')).toBeInTheDocument()
  })

  it('groups the catalogue by category and opens a badge with its progress', async () => {
    server.use(
      http.get(`${S}/badges/available`, () => ok({ badges: [], earned: 1, total: 2, by_category: { social: [{ ...badge(5, 'Connector', { category: 'social', rarity: 'rare' }), awarded_count: 3, has_earned: false, earned_at: null }], engagement: [{ ...badge(1, 'First Post'), awarded_count: 1, has_earned: true, earned_at: '2026-12-01T00:00:00' }] } })),
      http.get(`${S}/badges/5/details`, () => ok({ badge: { ...badge(5, 'Connector', { category: 'social', rarity: 'rare' }), awarded_count: 3, criteria: { connections: 10 } }, has_earned: false, earned_at: null, is_featured: false, progress: { current: 4, required: 10, remaining: 6, percentage: 40, type: 'connections_count' }, recent_earners: [{ name: 'Bob Smith', username: 'bob_math', avatar: null, earned_at: '2026-12-10T00:00:00' }] })),
    )
    render(<BadgesPage />, '/badges?tab=all', '/badges')
    expect(await screen.findByRole('heading', { name: 'Social' })).toBeInTheDocument()
    expect(screen.getByText('1 of 2 earned')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Connector: view details' }))
    const dialog = await screen.findByRole('dialog', { name: 'Connector' })
    expect(await within(dialog).findByText(/4 of 10 connections count · 6 to go/)).toBeInTheDocument()
    expect(within(dialog).getByRole('progressbar', { name: 'Your progress' })).toHaveAttribute('aria-valuenow', '40')
    expect(within(dialog).getByText('Bob Smith')).toBeInTheDocument()
  })

  it('lists badge progress closest-first and the top earners', async () => {
    server.use(
      http.get(`${S}/badges/progress`, () => ok({ total_unearned: 2, progress: [{ badge: badge(1, 'Far'), progress: { current: 1, required: 10, remaining: 9, percentage: 10, type: 'posts_count' } }, { badge: badge(2, 'Near'), progress: { current: 9, required: 10, remaining: 1, percentage: 90, type: 'posts_count' } }] })),
      http.get(`${S}/badges/top-earners`, () => ok([{ rank: 1, is_you: true, user: person(1, 'Alice Johnson'), reputation: { points: 120, level }, stats: { total_badges: 3, total_helpful: 0 } }])),
    )
    render(<BadgesPage />, '/badges?tab=progress', '/badges')
    const bars = await screen.findAllByRole('progressbar')
    expect(bars.map((b) => b.getAttribute('aria-label'))).toEqual(['Near progress', 'Far progress'])
    await userEvent.click(screen.getByRole('tab', { name: 'Top earners' }))
    expect(await screen.findByText('3 badges')).toBeInTheDocument()
  })
})

describe('Reputation', () => {
  it('shows points, level ladder with you marked, and the history', async () => {
    server.use(
      http.get(`${S}/reputation/me`, () => ok({ reputation: { points: 120, level: { name: 'Learner', icon: '📚', min: 51, max: 200, current_percent: 46 }, next_level: { name: 'Contributor', icon: '🤝', min_points: 201, points_needed: 81, progress_percentage: 46, level_range: 150 }, rank: { global: 1, percentile: 100, total_users: 2 } }, recent_changes: [] })),
      http.get(`${S}/reputation/levels`, () => ok({ levels: [{ name: 'Newbie', icon: '🌱', min: 0, max: 50 }, { name: 'Learner', icon: '📚', min: 51, max: 200 }], actions: [{ key: 'post_liked', points: 2, description: 'Your post is liked' }, { key: 'post_deleted', points: -5, description: 'A post is removed' }] })),
      http.get(`${S}/reputation/history`, ({ request }) => {
        const page = Number(new URL(request.url).searchParams.get('page'))
        return ok({ history: [{ id: page, action: page === 1 ? 'post_liked' : 'daily_login', points_change: page === 1 ? 5 : -2, created_at: '2026-12-18T10:00:00', related_type: null, related_id: null, reputation_before: 100, reputation_after: 105 }], pagination: { page, pages: 2, per_page: 15, total: 2 }, summary: { current_reputation: 120, total_gained: 40, total_lost: -4, net_change: 36 } })
      }),
    )
    render(<ReputationPage />, '/reputation', '/reputation')

    expect(await screen.findByText('81 more points')).toBeInTheDocument()
    expect(screen.getByRole('progressbar', { name: 'Progress to Contributor' })).toHaveAttribute('aria-valuenow', '46')
    expect(screen.getByRole('listitem', { current: 'step' })).toHaveTextContent('Learner')
    expect(await screen.findByText('Your post is liked')).toBeInTheDocument()
    expect(screen.getByText('-5')).toBeInTheDocument()
    expect(await screen.findByText('Post liked')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Load more' }))
    expect(await screen.findByText('Daily login')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Load more' })).not.toBeInTheDocument()
  })

  it('handles the top level and an empty history', async () => {
    server.use(
      http.get(`${S}/reputation/me`, () => ok({ reputation: { points: 900, level: { name: 'Master', icon: '👑', min: 801, max: 9999, current_percent: 100 }, next_level: null, rank: { global: 1, percentile: 100, total_users: 1 } }, recent_changes: [] })),
      http.get(`${S}/reputation/levels`, () => ok({ levels: [], actions: [] })),
      http.get(`${S}/reputation/history`, () => ok({ history: [], pagination: { page: 1, pages: 1, per_page: 15, total: 0 }, summary: { current_reputation: 900, total_gained: 0, total_lost: 0, net_change: 0 } })),
    )
    render(<ReputationPage />, '/reputation', '/reputation')
    expect(await screen.findByText('You’ve reached the highest level.')).toBeInTheDocument()
    expect(await screen.findByText(/No reputation changes yet/)).toBeInTheDocument()
  })
})

describe('Analytics', () => {
  afterEach(() => vi.restoreAllMocks())
  const day = (date: string, level: number, score: number) => ({ date, level, score, posts: score ? 1 : 0, comments: 0 })
  const stubAll = (over: Parameters<typeof server.use> = [] as never) =>
    server.use(
      ...over,
      http.get(`${S}/analytics/overview`, () => ok({ current_stats: { login_streak: 3, reputation_level: 'Learner', total_helpful: 0, total_posts: 4, total_reputation: 120 }, hero_stats: { activity_level: { level: 'moderate', emoji: '🙂' }, department_rank: 1, helpful_count: 0, weekly_views: 42, reputation_change: 30 }, quick_facts: { class_level: '300L', department: 'Computer Science', days_active: 5, joined_at: '2026-12-01T00:00:00' } })),
      http.get(`${S}/analytics/weekly-summary`, () => ok({ period: 'week', message: 'Nice week!', summary: { posts_created: 2, new_connections: 0, badges_earned: 1, reputation_earned: 30 } })),
      http.get(`${S}/analytics/activity-heatmap`, () => ok({ heatmap: [day('2026-12-14', 0, 0), day('2026-12-15', 2, 6), day('2026-12-16', 4, 20)], summary: { active_days: 2, total_days: 3, total_score: 26, avg_daily_score: 8.7, current_streak: 2, best_day: day('2026-12-16', 4, 20) } })),
      http.get(`${S}/analytics/engagement`, () => ok({ posts: { total_created: 4, total_views: 200, total_likes: 9, total_comments: 3, avg_views_per_post: 50, avg_likes_per_post: 2.25, engagement_rate: 6, best_post: { id: 4, title: 'Study notes 0', views: 80, likes: 5, comments: 2 } }, comments: { total_created: 3, total_likes: 1, marked_helpful: 1, marked_solution: 0 }, threads: { created: 0, joined: 1, messages_sent: 4 } })),
      http.get(`${S}/analytics/comparison`, () => ok({ your_stats: { posts: 4, helpful: 0, connections: 1, reputation: 120 }, average_stats: { posts: 2, helpful: 1, connections: 1, reputation: '60.0' }, comparison: { posts: { multiplier: 2, status: 'above_average' }, helpful: { multiplier: 0, status: 'below_average' }, connections: { multiplier: 1, status: 'average' }, reputation: { multiplier: '2.0', status: 'above_average' } } })),
      http.get(`${S}/analytics/impact`, () => ok({ impact: { people_reached: 12, questions_answered: 1, questions_solved: 0, resources_shared: 2, times_bookmarked: 3, total_helpful: 0, active_connections: 1 }, impact_score: 77 })),
      http.get(`${S}/analytics/insights`, () => ok({ generated_at: '2026-12-19T00:00:00', insights: [{ type: 'timing', icon: '📅', title: 'Best Posting Day', message: 'Your posts get 9.0 likes on Mondays', actionable: 'Try posting more on Mondays' }] })),
    )

  it('shows overview, heatmap, engagement, comparison, impact and insights', async () => {
    stubAll()
    render(<AnalyticsPage />, '/analytics', '/analytics')

    expect(await screen.findByText('Moderate')).toBeInTheDocument()
    expect(screen.getByText('+30')).toBeInTheDocument()
    expect(await screen.findByText('Nice week!')).toBeInTheDocument()
    expect(await screen.findByRole('img', { name: /Activity over the last 3 days. 2 active days./ })).toBeInTheDocument()
    expect(screen.getByText('2/3')).toBeInTheDocument()
    expect(await screen.findByRole('link', { name: 'See how it did' })).toHaveAttribute('href', '/analytics?post=4')
    expect(await screen.findAllByText('Above average')).toHaveLength(2)
    expect(screen.getByText('Below average')).toBeInTheDocument()
    expect(await screen.findByText('People reached')).toBeInTheDocument()
    expect(await screen.findByText('Best Posting Day')).toBeInTheDocument()
  })

  it('lists active days as text for people who cannot see the grid', async () => {
    stubAll()
    render(<AnalyticsPage />, '/analytics', '/analytics')
    await userEvent.click(await screen.findByText('Day by day'))
    expect(await screen.findByText(/Dec 16, 2026: 20 points/)).toBeInTheDocument()
    expect(screen.queryByText(/Dec 14, 2026/)).not.toBeInTheDocument()
  })

  it('shows the insights failure in place without breaking the rest of the page', async () => {
    stubAll([http.get(`${S}/analytics/insights`, () => HttpResponse.json({ status: 'error', message: 'Failed to generate insights' }, { status: 400 }))])
    render(<AnalyticsPage />, '/analytics', '/analytics')
    expect(await screen.findByText('Failed to generate insights')).toBeInTheDocument()
    expect(await screen.findByText('Nice week!')).toBeInTheDocument()
  })

  it('downloads a CSV with spreadsheet formulas neutralised', async () => {
    stubAll([http.get(`${S}/analytics/export`, ({ request }) => ok({ export_type: new URL(request.url).searchParams.get('type'), generated_at: '2026-12-19', truncated: false, records: [{ id: 1, title: '=HYPERLINK("http://x")', likes: 3 }] }))])
    let blob: Blob | undefined
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined)
    URL.createObjectURL = vi.fn((b: Blob) => { blob = b; return 'blob:test' })
    URL.revokeObjectURL = vi.fn()
    render(<AnalyticsPage />, '/analytics', '/analytics')
    await userEvent.click(await screen.findByRole('button', { name: /Posts/ }))
    await waitFor(() => expect(click).toHaveBeenCalled())
    const text = await new Promise<string>((res) => { const r = new FileReader(); r.onload = () => res(String(r.result)); r.readAsText(blob as Blob) })
    expect(text).toBe(`id,title,likes\r\n1,"'=HYPERLINK(""http://x"")",3`)
    expect(await screen.findByText('Posts exported (1 rows).')).toBeInTheDocument()
  })

  it('says when the server left older rows out of an export', async () => {
    stubAll([http.get(`${S}/analytics/export`, () => ok({ export_type: 'posts', generated_at: '2026-12-19', truncated: true, records: [{ id: 1 }] }))])
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined)
    URL.createObjectURL = vi.fn(() => 'blob:test')
    URL.revokeObjectURL = vi.fn()
    render(<AnalyticsPage />, '/analytics', '/analytics')
    await userEvent.click(await screen.findByRole('button', { name: /Posts/ }))
    expect(await screen.findByText(/older rows were left out/)).toBeInTheDocument()
    click.mockRestore()
  })

  it('says when there is nothing to export instead of downloading an empty file', async () => {
    stubAll([http.get(`${S}/analytics/export`, () => ok({ export_type: 'activity', generated_at: '2026-12-19', truncated: false, records: [] }))])
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined)
    render(<AnalyticsPage />, '/analytics', '/analytics')
    await userEvent.click(await screen.findByRole('button', { name: /Activity/ }))
    expect(await screen.findByText('There is nothing in activity to export yet.')).toBeInTheDocument()
    expect(click).not.toHaveBeenCalled()
  })

  it('shows one post’s numbers and goes back to the overview', async () => {
    stubAll([http.get(`${S}/analytics/post/4`, () => ok({ post: { id: 4, title: 'Study notes 0', posted_at: '2026-12-10T00:00:00' }, metrics: { views: 80, reactions: 5, comments: 2, bookmarks: 1, engagement_rate: 10 }, reactions: { like: 4, insightful: 1 }, timeline: [] }))])
    render(<AnalyticsPage />, '/analytics?post=4', '/analytics')
    expect(await screen.findByRole('heading', { name: 'Study notes 0' })).toBeInTheDocument()
    expect(screen.getByText('80')).toBeInTheDocument()
    expect(screen.getByText('Like · 4')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Open the post' })).toHaveAttribute('href', '/posts/4')
    await userEvent.click(screen.getByRole('button', { name: 'Back to overview' }))
    expect(await screen.findByText('Nice week!')).toBeInTheDocument()
  })

  it('shows a clear error for a post that is not yours', async () => {
    stubAll([http.get(`${S}/analytics/post/9`, () => HttpResponse.json({ status: 'error', message: 'Post not found' }, { status: 404 }))])
    render(<AnalyticsPage />, '/analytics?post=9', '/analytics')
    expect((await screen.findAllByText(/Post not found/)).length).toBeGreaterThan(0)
  })
})
