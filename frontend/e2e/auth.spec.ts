import { expect, test } from '@playwright/test'
import { PASSWORD, USERS } from './support/users'

// These start signed out, whatever the project default.
test.use({ storageState: { cookies: [], origins: [] } })

test('a visitor who opens a signed-in page is sent to sign in', async ({ page }) => {
  await page.goto('/settings')
  await expect(page).toHaveURL(/\/login/)
  await expect(page.getByRole('button', { name: 'Sign in' })).toBeVisible()
})

test('signing in with a wrong password says so and stays on the page', async ({ page }) => {
  await page.goto('/login')
  await page.getByLabel('Username or email').fill(USERS.alice.username)
  await page.getByLabel('Password').fill('not-the-password')
  await page.getByRole('button', { name: 'Sign in' }).click()
  await expect(page.getByRole('alert')).toContainText(/invalid credentials/i)
  await expect(page).toHaveURL(/\/login/)
})

test('signing in lands in the app and shows who you are', async ({ page }) => {
  await page.goto('/login')
  await page.getByLabel('Username or email').fill(USERS.alice.username)
  await page.getByLabel('Password').fill(PASSWORD)
  await page.getByRole('button', { name: 'Sign in' }).click()
  await expect(page).not.toHaveURL(/\/login/)
  await page.goto('/profile')
  await expect(page.getByRole('heading', { level: 1, name: USERS.alice.name })).toBeVisible()
})
