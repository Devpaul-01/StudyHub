import { expect, test } from '@playwright/test'
import { USERS } from './support/users'

// Named to run after the other specs: it publishes content, and they assert on the seeded data.

test.describe('posts and search', () => {
  test.use({ storageState: USERS.alice.state })

  test('a new post is published, survives a reload and can be found by search', async ({ page }) => {
    const title = `Photosynthesis revision ${Date.now()}`
    await page.goto('/posts/new')
    await page.getByRole('textbox', { name: /^title/i }).fill(title)
    await page.getByRole('textbox', { name: /^details/i }).fill('Light reactions happen in the thylakoid.')
    await page.getByRole('button', { name: 'Post', exact: true }).click()
    await expect(page).toHaveURL(/\/posts\/\d+$/)
    await page.reload()
    await expect(page.getByRole('heading', { name: title })).toBeVisible()

    await page.goto(`/search?q=${encodeURIComponent(title)}`)
    await expect(page.getByRole('link', { name: title }).first()).toBeVisible()
  })
})

test.describe('admin panel', () => {
  test.describe('as an admin', () => {
    test.use({ storageState: USERS.dana.state })

    test('lands on the panel and sees the queue and live system status', async ({ page }) => {
      await page.goto('/')
      await expect(page).toHaveURL(/\/admin$/)
      await expect(page.getByRole('link', { name: 'Threads' })).toHaveCount(0)
      await expect(page.getByRole('heading', { name: 'Moderation queue' })).toBeVisible()
      await expect(page.getByText('No reports match this filter.')).toBeVisible()
      await expect(page.getByText('Database')).toBeVisible()
      await expect(page.getByText('Connected', { exact: true })).toBeVisible()
    })
  })

  test.describe('as a student', () => {
    test.use({ storageState: USERS.bob.state })

    test('is refused', async ({ page }) => {
      await page.goto('/admin')
      await expect(page.getByText('You don’t have access to this area.')).toBeVisible()
    })
  })
})
