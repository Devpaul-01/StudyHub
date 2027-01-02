import type { APIRequestContext } from '@playwright/test'
import { expect, test } from './support/students'
import { USERS } from './support/users'

/** The path of the newest verification link mailed to `to`, read from the fake mail server. */
async function verificationLink(request: APIRequestContext, to: string, atLeast = 1): Promise<string> {
  let link = ''
  await expect
    .poll(async () => {
      const all = (await (await request.get('http://localhost:4010/__mail')).json()) as { to: string; raw: string }[]
      const links = all.filter((m) => m.to === to).flatMap((m) => {
        const found = m.raw.replace(/=\n/g, '').replace(/=3D/g, '=').match(/https?:\/\/[^\s"<>]+\/verify-email\/[^\s"<>]+/)
        return found ? [new URL(found[0]).pathname] : []
      })
      link = links.at(-1) ?? ''
      return links.length
    }, { timeout: 20_000 })
    .toBeGreaterThanOrEqual(atLeast)
  return link
}

test('sign-up: resend the email, a taken username, study details and first connections', async ({ browser, baseURL, student, request }) => {
  const subject = `topology${Date.now().toString(36)}`
  await student('Already Here', [subject])
  await student('Also Here', [subject])
  await student('Third Here', [subject])
  const context = await browser.newContext({ baseURL, storageState: { cookies: [], origins: [] } })
  const page = await context.newPage()
  const id = Date.now().toString().slice(-8)
  const email = `join${id}@e2e.test`

  await page.goto('/register')
  await page.getByLabel('Full name').fill('Joan Joiner')
  await page.getByLabel('Email', { exact: true }).fill(email)
  await page.getByRole('button', { name: 'Create account' }).click()
  await verificationLink(request, email)
  await page.getByRole('button', { name: 'Send the link again' }).click()
  await page.goto(await verificationLink(request, email, 2))

  await page.getByLabel('Username').fill('homepage')
  await expect(page.getByText('@homepage is available.')).toBeHidden()
  await page.getByLabel('Password', { exact: true }).fill('first-pass-1')
  await page.getByLabel('Repeat password').fill('first-pass-1')
  await page.getByRole('button', { name: 'Finish sign-up' }).click()
  await expect(page.getByText(/taken|already/i).first()).toBeVisible()
  await expect(page).toHaveURL(/complete-registration/)
  await page.getByLabel('Username').fill(`joan${id}`)
  await expect(page.getByText(`@joan${id} is available.`)).toBeVisible()
  await page.getByRole('button', { name: 'Finish sign-up' }).click()

  await expect(page).toHaveURL(/onboarding/)
  await page.getByLabel('Department').fill('History')
  await page.getByRole('combobox', { name: 'Level' }).click()
  await page.getByRole('option', { name: '200 Level' }).click()
  await page.getByLabel('Subjects you’re studying').fill(subject)
  await page.getByLabel('Subjects you need help with').fill(subject)
  await page.getByRole('checkbox', { name: 'Studying in groups' }).check()
  await page.getByRole('button', { name: 'Save and continue' }).click()

  const people = page.getByRole('list', { name: 'Suggested people' })
  await expect(people.getByRole('listitem').nth(2)).toBeVisible()
  const first = people.getByRole('button', { name: /^Connect with / }).first()
  const name = (await first.getAttribute('aria-label'))!.replace('Connect with ', '')
  await first.click()
  await expect(people.getByRole('button', { name: `Request sent to ${name}` }).first()).toBeVisible()
  await page.getByRole('button', { name: 'Connect with everyone' }).click()
  await expect(people.getByRole('button', { name: /^Connect with / })).toHaveCount(0)
  await page.getByRole('button', { name: 'Continue' }).click()
  await expect(page).not.toHaveURL(/onboarding/)
  // what was answered in onboarding is there to edit afterwards
  await page.goto('/settings?section=academic')
  await expect(page.getByText(subject).first()).toBeVisible()
  await expect(page.getByText(subject).first()).toBeVisible()
  await context.close()
})

test('an expired access token is renewed without signing the student out', async ({ student }) => {
  const { page } = await student('Long Session')
  await page.goto('/settings')
  const cookies = await page.context().cookies()
  const access = cookies.find((c) => /access/i.test(c.name))
  expect(access, `cookies: ${cookies.map((c) => c.name).join(', ')}`).toBeTruthy()
  await page.context().clearCookies({ name: access!.name })
  const renewed = page.waitForResponse((r) => r.url().includes('/student/refresh-token'))
  await page.goto('/profile')
  expect((await renewed).status()).toBe(200)
  await expect(page.getByRole('heading', { level: 1, name: 'Long Session' })).toBeVisible()
})

test('the Google button starts the Google sign-in', async ({ browser, baseURL }) => {
  const context = await browser.newContext({ baseURL, storageState: { cookies: [], origins: [] } })
  const page = await context.newPage()
  await page.goto('/login')
  const href = await page.getByRole('link', { name: /google/i }).getAttribute('href')
  const start = await context.request.get(href!, { maxRedirects: 0 })
  expect(start.status()).toBe(302)
  const next = new URL(start.headers()['location']!, new URL(href!, baseURL))
  const login = await context.request.get(next.pathname.startsWith('/api') ? next.pathname : `/api${next.pathname}`, { maxRedirects: 0 })
  expect(login.headers()['location']).toContain('accounts.google.com')
  await context.close()
})

test('Learnora can give a conversation a new title', async ({ student }) => {
  const { page } = await student('Title Tester')
  await page.goto('/learnora')
  await page.getByRole('textbox', { name: /message|ask/i }).fill('Explain eigenvalues')
  await page.getByRole('button', { name: /^send/i }).click()
  await expect(page).toHaveURL(/\/learnora\/\d+/)
  await page.getByRole('button', { name: 'Conversation actions' }).click()
  await page.getByRole('menuitem', { name: 'Regenerate title' }).click()
  await expect(page.getByText('Title updated')).toBeVisible()
})

test.describe('admin operations', () => {
  test.use({ storageState: USERS.dana.state })

  test('reconciliation and a leaderboard snapshot', async ({ page }) => {
    await page.goto('/admin')
    await page.getByRole('button', { name: 'Run reconciliation' }).click()
    await expect(page.getByText(/Checked \d+ counters/)).toBeVisible()
    await page.getByRole('button', { name: 'Take weekly snapshot' }).click()
    await expect(page.getByRole('button', { name: 'Take daily snapshot' })).toHaveCount(0)
    await expect(page.getByText(/Snapshot taken|No snapshot taken/)).toBeVisible()
  })
})
