import { expect, test, type APIRequestContext } from '@playwright/test'

test.use({ storageState: { cookies: [], origins: [] } })

/** The path of the newest emailed link of one kind, read from the fake mail server. */
async function emailedLink(request: APIRequestContext, to: string, kind: string): Promise<string> {
  let link = ''
  await expect
    .poll(
      async () => {
        const all = (await (await request.get('http://localhost:4010/__mail')).json()) as { to: string; raw: string }[]
        for (const message of all.filter((m) => m.to === to)) {
          // Undo quoted-printable line wrapping and "=" escapes.
          const body = message.raw.replace(/=\n/g, '').replace(/=3D/g, '=')
          const found = body.match(new RegExp(`https?://[^\\s"<>]+/${kind}/[^\\s"<>]+`))
          if (found) link = new URL(found[0]).pathname
        }
        return link
      },
      { timeout: 20_000 },
    )
    .not.toBe('')
  return link
}

test('sign up, confirm the email, finish onboarding, then reset the password', async ({ page, request }) => {
  const id = Date.now().toString().slice(-8)
  const email = `new${id}@e2e.test`

  await page.goto('/register')
  await page.getByLabel('Full name').fill('Nina New')
  await page.getByLabel('Email', { exact: true }).fill(email)
  await page.getByRole('button', { name: 'Create account' }).click()

  await page.goto(await emailedLink(request, email, 'verify-email'))
  await expect(page).toHaveURL(/complete-registration/)
  await page.getByLabel('Username').fill(`nina${id}`)
  await page.getByLabel('Password', { exact: true }).fill('first-pass-1')
  await page.getByLabel('Repeat password').fill('first-pass-1')
  await page.getByRole('button', { name: 'Finish sign-up' }).click()

  await expect(page).toHaveURL(/onboarding/)
  await page.getByRole('button', { name: 'Skip for now' }).click()

  await page.context().clearCookies()
  await page.evaluate(() => localStorage.clear())
  await page.goto('/forgot-password')
  await page.getByLabel('Email or username').fill(email)
  await page.getByRole('button', { name: 'Send reset link' }).click()

  await page.goto(await emailedLink(request, email, 'verify-reset'))
  await page.getByLabel('New password', { exact: true }).fill('second-pass-2')
  await page.getByLabel('Repeat new password').fill('second-pass-2')
  await page.getByRole('button', { name: 'Save password and sign in' }).click()
  await expect(page).not.toHaveURL(/reset/)

  // A second, signed-out browser proves the new password really was saved.
  await page.context().clearCookies()
  await page.evaluate(() => localStorage.clear())
  await page.goto('/login')
  await page.getByLabel('Username or email').fill(email)
  await page.getByLabel('Password', { exact: true }).fill('second-pass-2')
  await page.getByRole('button', { name: /^(sign|log) in$/i }).click()
  await expect(page).not.toHaveURL(/login/)
})
