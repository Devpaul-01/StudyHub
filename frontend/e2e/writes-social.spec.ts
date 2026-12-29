import { expect, test, type Browser, type BrowserContext, type Page } from '@playwright/test'
import { USERS } from './support/users'

// Named to run after the read-only specs, which assert on the seeded data.

const opened: BrowserContext[] = []
test.afterEach(async () => {
  await Promise.all(opened.splice(0).map((c) => c.close()))
})

async function as(browser: Browser, user: keyof typeof USERS): Promise<Page> {
  const context = await browser.newContext({ storageState: USERS[user].state })
  opened.push(context)
  return context.newPage()
}

async function send(page: Page, text: string) {
  await page.getByRole('textbox', { name: 'Message' }).fill(text)
  await page.getByRole('button', { name: 'Send message' }).click()
  await expect(page.getByText(text).last()).toBeVisible()
}

test('a direct message reaches the other person and survives a reload', async ({ browser }) => {
  const alice = await as(browser, 'alice')
  await alice.goto(`/u/${USERS.bob.username}`)
  await alice.getByRole('link', { name: 'Message', exact: true }).click()
  await expect(alice).toHaveURL(/\/messages\/\d+$/)
  const text = `Shall we revise tonight? ${Date.now()}`
  await send(alice, text)
  await alice.reload()
  await expect(alice.getByText(text).last()).toBeVisible()

  const bob = await as(browser, 'bob')
  await bob.goto('/messages')
  await expect(bob.getByText(text).first()).toBeVisible()
})

test('a connection request notifies the receiver, who can accept it', async ({ browser }) => {
  const carol = await as(browser, 'carol')
  await carol.goto(`/u/${USERS.alice.username}`)
  await carol.getByRole('button', { name: 'Connect', exact: true }).click()
  const dialog = carol.getByRole('dialog')
  if (await dialog.isVisible().catch(() => false)) await dialog.getByRole('button', { name: /send|connect/i }).click()
  await expect(carol.getByRole('button', { name: 'Connect', exact: true })).toBeHidden()

  const alice = await as(browser, 'alice')
  await alice.goto('/notifications')
  await expect(alice.getByText(new RegExp(USERS.carol.name)).first()).toBeVisible()
  await alice.goto('/connections?tab=requests')
  await alice.getByRole('button', { name: 'Accept' }).click()
  await expect(alice.getByRole('button', { name: 'Accept' })).toBeHidden()

  await carol.reload()
  await expect(carol.getByRole('link', { name: 'Message', exact: true })).toBeVisible()
})

test('a study thread can be created and posted in', async ({ browser }) => {
  const alice = await as(browser, 'alice')
  await alice.goto('/threads/new')
  const title = `Calculus group ${Date.now()}`
  await alice.getByRole('textbox', { name: /^title/i }).fill(title)
  await alice.getByRole('button', { name: 'Create thread' }).click()
  await expect(alice).toHaveURL(/\/threads\/\d+$/)
  const text = 'First meeting is on Friday.'
  await send(alice, text)
  await alice.reload()
  await expect(alice.getByText(text).last()).toBeVisible()
  await expect(alice.getByText(title).first()).toBeVisible()
})
