import { expect, test, type Browser, type BrowserContext, type Page } from '@playwright/test'
import { USERS } from './support/users'

// Named to run after the other specs: it blocks a seeded connection.

const opened: BrowserContext[] = []
test.afterEach(async () => {
  await Promise.all(opened.splice(0).map((c) => c.close()))
})

async function as(browser: Browser, user: keyof typeof USERS): Promise<Page> {
  const context = await browser.newContext({ storageState: USERS[user].state })
  opened.push(context)
  return context.newPage()
}

const file = { name: 'plan.txt', mimeType: 'text/plain', buffer: Buffer.from('week one') }

async function sendWithFile(page: Page, text: string) {
  await page.locator('input[type=file]').last().setInputFiles(file)
  await expect(page.getByText(file.name).last()).toBeVisible()
  await page.getByRole('textbox', { name: 'Message' }).fill(text)
  await page.getByRole('button', { name: 'Send message' }).click()
  await expect(page.getByText(text).last()).toBeVisible()
}

test('a connection added to a new thread can share a file in the thread', async ({ browser }) => {
  test.setTimeout(90_000)
  const alice = await as(browser, 'alice')
  const title = `Physics group ${Date.now()}`
  await alice.goto('/threads/new')
  await alice.getByRole('textbox', { name: /^title/i }).fill(title)
  await alice.getByRole('checkbox', { name: new RegExp(USERS.bob.name) }).check()
  await alice.getByRole('button', { name: 'Create thread' }).click()
  await expect(alice).toHaveURL(/\/threads\/\d+$/)
  const url = new URL(alice.url()).pathname

  const bob = await as(browser, 'bob')
  await bob.goto(url)
  const text = `Here is the plan ${Date.now()}`
  await sendWithFile(bob, text)

  await alice.reload()
  await expect(alice.getByText(text).last()).toBeVisible()
  await expect(alice.getByText(file.name).last()).toBeVisible()
})

test('a thread can be renamed, left by a member and deleted by its owner', async ({ browser }) => {
  test.setTimeout(90_000)
  const alice = await as(browser, 'alice')
  const title = `Chemistry group ${Date.now()}`
  await alice.goto('/threads/new')
  await alice.getByRole('textbox', { name: /^title/i }).fill(title)
  await alice.getByRole('checkbox', { name: new RegExp(USERS.bob.name) }).check()
  await alice.getByRole('button', { name: 'Create thread' }).click()
  await expect(alice).toHaveURL(/\/threads\/\d+$/)
  const url = new URL(alice.url()).pathname

  await alice.getByRole('button', { name: 'Thread options' }).click()
  await alice.getByRole('menuitem', { name: 'Settings' }).click()
  const renamed = `${title} (renamed)`
  await alice.getByRole('textbox', { name: /^title/i }).fill(renamed)
  await alice.getByRole('button', { name: 'Save changes' }).click()
  await expect(alice.getByRole('button', { name: 'Save changes' })).toBeDisabled()

  const bob = await as(browser, 'bob')
  await bob.goto(url)
  await expect(bob.getByText(renamed).first()).toBeVisible()
  await bob.getByRole('button', { name: 'Thread options' }).click()
  await bob.getByRole('menuitem', { name: 'Leave thread' }).click()
  await bob.getByRole('button', { name: 'Leave', exact: true }).click()
  await expect(bob).not.toHaveURL(new RegExp(`${url}$`))

  await alice.getByRole('button', { name: 'Delete thread' }).click()
  await alice.getByRole('textbox', { name: /to confirm/ }).fill(renamed)
  await alice.getByRole('button', { name: 'Delete forever' }).click()
  await expect(alice).toHaveURL(/\/threads$/)
  await expect(alice.getByText(renamed)).toBeHidden()
})

test('a chat file can be sent, the message deleted, and the person blocked and unblocked', async ({ browser }) => {
  test.setTimeout(90_000)
  const alice = await as(browser, 'alice')
  await alice.goto(`/u/${USERS.bob.username}`)
  await alice.getByRole('link', { name: 'Message', exact: true }).click()
  await expect(alice).toHaveURL(/\/messages\/\d+$/)
  const chat = new URL(alice.url()).pathname
  const text = `Draft to remove ${Date.now()}`
  await sendWithFile(alice, text)
  await alice.reload()
  await expect(alice.getByText(file.name).last()).toBeVisible()

  await alice.getByRole('button', { name: 'Message actions' }).last().click()
  await alice.getByRole('menuitem', { name: 'Delete for everyone' }).click()
  await alice.getByRole('button', { name: 'Delete', exact: true }).click()
  await expect(alice.getByRole('log').getByText(text)).toBeHidden()

  await alice.getByRole('button', { name: 'Conversation options' }).click()
  await alice.getByRole('menuitem', { name: 'Block' }).click()
  await alice.getByRole('button', { name: 'Block', exact: true }).click()
  await expect(alice.getByText(`You blocked ${USERS.bob.name}.`)).toBeVisible()

  await alice.getByRole('link', { name: 'Unblock them' }).click()
  await alice.getByRole('button', { name: 'Unblock', exact: true }).click()
  await expect(alice.getByRole('button', { name: 'Unblock', exact: true })).toBeHidden()
  await alice.goto(chat)
  await expect(alice.getByText(`You blocked ${USERS.bob.name}.`)).toBeHidden()
})
