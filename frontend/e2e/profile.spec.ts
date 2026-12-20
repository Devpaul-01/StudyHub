import { expect, test } from '@playwright/test'
import { signedIn } from './support/session'
import { USERS } from './support/users'

test.use({ storageState: USERS.alice.state })

test('my profile shows my details, stats and a way to edit', async ({ page }) => {
  await page.goto('/profile')
  await expect(page.getByRole('heading', { level: 1, name: USERS.alice.name })).toBeVisible()
  await expect(page.getByText('@alice_codes')).toBeVisible()
  await expect(page.getByText('Computer Science')).toBeVisible()
  await expect(page.getByText('Reputation level: Learner')).toBeVisible()
  await expect(page.getByRole('term').filter({ hasText: 'Posts' })).toBeVisible()
  await expect(page.getByRole('link', { name: /edit profile/i })).toHaveAttribute('href', '/settings')
  // Seeded badges and posts are listed
  await expect(page.getByRole('heading', { name: 'Badges' })).toBeVisible()
  await expect(page.getByRole('link', { name: /Study notes 0/ })).toBeVisible()
})

test('the old server-rendered profile URLs land on the app profile', async ({ page }) => {
  await page.goto('/student/profile/view/bob_math')
  await expect(page).toHaveURL(/\/u\/bob_math$/)
  await expect(page.getByRole('heading', { level: 1, name: USERS.bob.name })).toBeVisible()
  await page.goto('/student/profile/me')
  await expect(page).toHaveURL(/\/profile$/)
})

test('another student’s profile has no edit or pin controls', async ({ page }) => {
  await page.goto('/u/bob_math')
  await expect(page.getByRole('heading', { level: 1, name: USERS.bob.name })).toBeVisible()
  await expect(page.getByRole('link', { name: /edit profile/i })).toHaveCount(0)
  await expect(page.getByRole('button', { name: /^(Pin|Unpin) / })).toHaveCount(0)
})

test('a profile that does not exist says so', async ({ page }) => {
  await page.goto('/u/nobody_here_123')
  await expect(page.getByRole('heading', { name: 'Not found' })).toBeVisible()
  await expect(page.getByText('User not found')).toBeVisible()
})

test('pinning a post is remembered after a reload', async ({ page }) => {
  await page.goto('/profile')
  const pin = page.getByRole('button', { name: 'Pin Study notes 1', exact: true })
  await pin.click()
  await expect(page.getByRole('button', { name: 'Unpin Study notes 1' })).toBeVisible()
  await page.reload()
  await expect(page.getByRole('button', { name: 'Unpin Study notes 1' })).toBeVisible()
  // and it can be undone
  await page.getByRole('button', { name: 'Unpin Study notes 1' }).click()
  await expect(page.getByRole('button', { name: 'Pin Study notes 1', exact: true })).toBeVisible()
})

test('a private profile shows others only the short version', async ({ browser, page, baseURL }) => {
  const carol = await signedIn(browser, 'carol', baseURL as string)
  try {
    // Carol makes her profile private; Alice, who is not connected to her, sees the short view.
    await carol.api.post('/student/profile/visibility-settings', { set_profile_private: true })
    await page.goto('/u/carol_chem')
    await expect(page.getByText(/this profile is private/i)).toBeVisible()
    await expect(page.getByRole('term').filter({ hasText: 'Comments' })).toHaveCount(0)
    await expect(page.getByRole('heading', { name: 'Pinned posts' })).toBeVisible()
  } finally {
    await carol.api.post('/student/profile/visibility-settings', { set_profile_private: false })
    await carol.close()
  }
})
