import { readFileSync } from 'node:fs'
import { expect, test } from '@playwright/test'
import { USERS } from './support/users'

test.use({ storageState: USERS.alice.state })

test.describe('leaderboard', () => {
  test('ranks everyone by reputation, marks you, and links to profiles', async ({ page }) => {
    await page.goto('/leaderboard')
    const table = page.getByRole('table', { name: 'Leaderboard' })
    const rows = table.getByRole('row')
    await expect(rows.nth(1)).toContainText(USERS.alice.name)
    await expect(rows.nth(1)).toHaveAttribute('aria-current', 'true')
    await expect(rows.nth(2)).toContainText(USERS.bob.name)
    await expect(rows.nth(3)).toContainText(USERS.carol.name)
    await expect(table.getByText('Reputation level: Learner').filter({ visible: true })).toHaveCount(1)
    await expect(page.getByRole('term').filter({ hasText: 'Students' })).toBeVisible()
    await table.getByRole('link', { name: USERS.bob.name }).click()
    await expect(page).toHaveURL(/\/u\/bob_math$/)
  })

  test('the department filter narrows the board and the choice is in the URL', async ({ page }) => {
    await page.goto('/leaderboard')
    await page.getByRole('combobox', { name: 'Department' }).click()
    await page.getByRole('option', { name: 'Mathematics' }).click()
    await expect(page).toHaveURL(/department=Mathematics/)
    const table = page.getByRole('table', { name: 'Leaderboard' })
    await expect(table.getByRole('row')).toHaveCount(2) // header + Bob
    await expect(table).toContainText(USERS.bob.name)
    await expect(table).not.toContainText(USERS.carol.name)
  })

  test('the period can be changed and survives a reload', async ({ page }) => {
    await page.goto('/leaderboard?period=weekly')
    await expect(page.getByRole('combobox', { name: 'Period' })).toContainText(/week/i)
    await expect(page.getByRole('table', { name: 'Leaderboard' })).toBeVisible()
    await page.reload()
    await expect(page.getByRole('combobox', { name: 'Period' })).toContainText(/week/i)
  })

  test('the connections board shows only people you are connected with', async ({ page }) => {
    await page.goto('/leaderboard?scope=connections')
    const table = page.getByRole('table', { name: /you and your connections/i })
    await expect(table).toContainText(USERS.alice.name)
    await expect(table).toContainText(USERS.bob.name)
    await expect(table).not.toContainText(USERS.carol.name)
  })

  test('someone with no connections is invited to connect, not shown an empty table', async ({ browser, baseURL }) => {
    const ctx = await browser.newContext({ storageState: USERS.carol.state, baseURL })
    const page = await ctx.newPage()
    await page.goto('/leaderboard?scope=connections')
    await expect(page.getByText('Connect with classmates to compare')).toBeVisible()
    await ctx.close()
  })

  test('my score: position, level progress, nearby students and the breakdown', async ({ page }) => {
    await page.goto('/leaderboard?scope=score')
    await expect(page.getByRole('heading', { name: 'Your position' })).toBeVisible()
    await expect(page.getByRole('progressbar', { name: 'Progress to the next level' })).toBeVisible()
    await expect(page.getByRole('heading', { name: 'Around you' })).toBeVisible()
    await expect(page.getByRole('heading', { name: 'How your score is made' })).toBeVisible()
    await expect(page.getByRole('heading', { name: 'Ways to earn more' })).toBeVisible()
  })
})

test.describe('badges', () => {
  test('lists earned badges and features and unfeatures one', async ({ page }) => {
    await page.goto('/badges')
    // At least the three seeded badges: the background worker may have awarded more by now.
    const summary = page.getByText(/\d+ earned · 1\/3 featured/)
    await expect(summary).toBeVisible()
    const earned = Number((await summary.innerText()).match(/(\d+) earned/)?.[1])
    expect(earned).toBeGreaterThanOrEqual(3)
    await expect(page.getByRole('button', { name: /^(Feature|Unfeature) / })).toHaveCount(earned)
    const first = page.getByRole('button', { name: /^Feature / }).first()
    const label = (await first.getAttribute('aria-label')) as string
    await first.click()
    await expect(page.getByText(/2\/3 featured/)).toBeVisible()
    await page.reload()
    await expect(page.getByText(/2\/3 featured/)).toBeVisible()
    await page.getByRole('button', { name: label.replace('Feature', 'Unfeature') }).click()
    await expect(page.getByText(/1\/3 featured/)).toBeVisible()
  })

  test('featuring up to three works and a fourth is not offered', async ({ page }) => {
    await page.goto('/badges')
    await expect(page.getByText(/1\/3 featured/)).toBeVisible()
    await page.getByRole('button', { name: /^Feature / }).first().click()
    await expect(page.getByText(/2\/3 featured/)).toBeVisible()
    await page.getByRole('button', { name: /^Feature / }).first().click()
    await expect(page.getByText(/3\/3 featured/)).toBeVisible()
    await expect(page.getByText(/You can feature up to 3 badges/)).toBeVisible()
    // put it back as it was: only the first badge featured
    const unfeature = page.getByRole('button', { name: /^Unfeature / })
    await unfeature.nth(2).click()
    await expect(page.getByText(/2\/3 featured/)).toBeVisible()
    await page.getByRole('button', { name: /^Unfeature / }).nth(1).click()
    await expect(page.getByText(/1\/3 featured/)).toBeVisible()
  })

  test('checking for new badges reports what was found', async ({ page }) => {
    await page.goto('/badges')
    await page.getByRole('button', { name: 'Check for new badges' }).click()
    await expect(page.getByText(/You earned: |No new badges yet/)).toBeVisible()
  })

  test('the catalogue is grouped by category and a badge opens with its details', async ({ page }) => {
    await page.goto('/badges?tab=all')
    await expect(page.getByText(/\d+ of \d+ earned/)).toBeVisible()
    const headings = page.getByRole('heading', { level: 2 })
    expect(await headings.count()).toBeGreaterThan(1)
    await page.getByRole('button', { name: /: view details$/ }).first().click()
    const dialog = page.getByRole('dialog')
    await expect(dialog).toBeVisible()
    await expect(page).toHaveURL(/badge=\d+/)
    await page.keyboard.press('Escape')
    await expect(dialog).toBeHidden()
    await expect(page).not.toHaveURL(/badge=/)
  })

  test('badges in progress show how far along they are, and top earners are ranked', async ({ page }) => {
    await page.goto('/badges?tab=progress')
    await expect(page.getByRole('progressbar').first()).toBeVisible()
    await page.getByRole('tab', { name: 'Top earners' }).click()
    await expect(page.getByRole('listitem').filter({ hasText: USERS.alice.name })).toContainText('badges')
  })
})

test.describe('reputation', () => {
  test('shows points, level, the next level, the ladder and history', async ({ page }) => {
    await page.goto('/reputation')
    await expect(page.getByText('120', { exact: false }).first()).toBeVisible()
    await expect(page.getByText('Learner').first()).toBeVisible()
    await expect(page.getByText(/more points/)).toBeVisible()
    await expect(page.getByRole('progressbar', { name: /Progress to /i })).toBeVisible()
    await expect(page.locator('li[aria-current="step"]')).toContainText('Learner')
    await expect(page.getByRole('heading', { name: 'History' })).toBeVisible()
    await expect(page.getByRole('list').filter({ hasText: /Post liked|Comment helpful|Answer accepted|Daily login/ }).first()).toBeVisible()
  })

  test('is reachable from the account menu', async ({ page }) => {
    await page.goto('/')
    await page.getByRole('button', { name: 'Account menu' }).click()
    await page.getByRole('menuitem', { name: 'Reputation' }).click()
    await expect(page).toHaveURL(/\/reputation$/)
  })
})

test.describe('analytics', () => {
  test('shows overview, weekly summary, heatmap, engagement, comparison and impact', async ({ page }) => {
    await page.goto('/analytics')
    await expect(page.getByRole('heading', { level: 1, name: 'Analytics' })).toBeVisible()
    await expect(page.getByRole('term').filter({ hasText: 'Activity level' })).toBeVisible()
    await expect(page.getByRole('heading', { name: 'This week' })).toBeVisible()
    await expect(page.getByRole('img', { name: /Activity over the last \d+ days/ })).toBeVisible()
    await expect(page.getByRole('heading', { name: 'Engagement' })).toBeVisible()
    await expect(page.getByRole('heading', { name: 'You and the average student' })).toBeVisible()
    await expect(page.getByRole('heading', { name: 'Your impact' })).toBeVisible()
  })

  test('insights load on PostgreSQL (they used SQLite-only SQL before)', async ({ page }) => {
    await page.goto('/analytics')
    const panel = page.locator('section, div').filter({ has: page.getByRole('heading', { name: 'Insights' }) }).last()
    await expect(page.getByRole('heading', { name: 'Insights' })).toBeVisible()
    await expect(page.getByText('Failed to generate insights')).toHaveCount(0)
    await expect(panel).toBeVisible()
  })

  test('the best post opens its own numbers and goes back', async ({ page }) => {
    await page.goto('/analytics')
    await page.getByRole('link', { name: 'See how it did' }).click()
    await expect(page).toHaveURL(/analytics\?post=\d+/)
    await expect(page.getByRole('heading', { name: /Study notes/ })).toBeVisible()
    await expect(page.getByRole('term').filter({ hasText: 'Views' })).toBeVisible()
    await page.getByRole('button', { name: 'Back to overview' }).click()
    await expect(page.getByRole('heading', { name: 'This week' })).toBeVisible()
  })

  test('another student’s post is not available in your analytics', async ({ page }) => {
    await page.goto('/analytics?post=999999')
    await expect(page.getByText(/not found|not authorized|access/i).first()).toBeVisible()
  })

  test('exports posts as a CSV file with a header and one row per post', async ({ page }) => {
    await page.goto('/analytics')
    const download = page.waitForEvent('download')
    await page.getByRole('button', { name: /Posts/ }).click()
    const file = await download
    expect(file.suggestedFilename()).toMatch(/^studyhub-posts-\d{4}-\d{2}-\d{2}\.csv$/)
    const text = readFileSync((await file.path()) as string, 'utf8')
    const lines = text.trim().split('\r\n')
    expect(lines[0]).toContain('title')
    expect(lines.length).toBeGreaterThanOrEqual(5) // header + 4 seeded posts
    expect(text).toContain('Study notes 0')
  })
})
