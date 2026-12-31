import { expect, test, type Browser, type BrowserContext, type Page } from '@playwright/test'
import { PASSWORD, USERS } from './support/users'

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

async function newPost(page: Page, title: string, tag?: string) {
  await page.goto('/posts/new')
  await page.getByRole('textbox', { name: /^title/i }).fill(title)
  await page.getByRole('textbox', { name: /^details/i }).fill('Some details about it.')
  if (tag) {
    await page.getByPlaceholder('Add a tag and press Enter').fill(tag)
    await page.keyboard.press('Enter')
  }
  await page.getByRole('button', { name: 'Post', exact: true }).click()
  await expect(page).toHaveURL(/\/posts\/\d+$/)
}

test('bookmarks can be filed in folders and annotated, and tags lead to posts', async ({ browser }) => {
  const alice = await as(browser, 'alice')
  const title = `Vectors summary ${Date.now()}`
  await newPost(alice, title, 'vectors')
  await alice.getByRole('button', { name: 'Bookmark', exact: true }).click()
  await expect(alice.getByRole('button', { name: 'Remove bookmark' })).toBeVisible()

  await alice.goto('/bookmarks')
  await alice.getByRole('button', { name: 'New folder' }).click()
  await alice.getByRole('textbox', { name: 'Folder name' }).fill('Exams')
  await alice.getByRole('dialog').getByRole('button', { name: /create/i }).click()
  await expect(alice.getByRole('tab', { name: /Exams/ })).toBeVisible()
  await alice.getByRole('tab', { name: /^All/ }).click()
  await alice.getByRole('button', { name: `Add note for ${title}` }).click()
  await alice.getByRole('dialog').getByRole('textbox').fill('Revise on Sunday')
  await alice.getByRole('button', { name: 'Save note' }).click()
  await alice.reload()
  await expect(alice.getByText('Revise on Sunday')).toBeVisible()

  await alice.goto('/tags')
  await alice.getByRole('link', { name: /vectors/ }).first().click()
  await expect(alice.getByRole('link', { name: title })).toBeVisible()
})

test('a notification preference is remembered', async ({ browser }) => {
  const alice = await as(browser, 'alice')
  await alice.goto('/notifications/settings')
  const first = alice.getByRole('switch').first()
  await expect(first).toBeVisible()
  const before = await first.isChecked()
  const saved = alice.waitForResponse((r) => r.request().method() !== 'GET' && /notification/.test(r.url()))
  await first.click()
  expect((await saved).ok()).toBe(true)
  await alice.reload()
  await expect(alice.getByRole('switch').first()).toBeChecked({ checked: !before })
})

test('someone can ask to join a thread and be approved', async ({ browser }) => {
  test.setTimeout(90_000)
  const alice = await as(browser, 'alice')
  const title = `Biology circle ${Date.now()}`
  await alice.goto('/threads/new')
  await alice.getByRole('textbox', { name: /^title/i }).fill(title)
  await alice.getByRole('button', { name: 'Create thread' }).click()
  await expect(alice).toHaveURL(/\/threads\/\d+$/)
  const url = new URL(alice.url()).pathname

  const carol = await as(browser, 'carol')
  await carol.goto('/threads?tab=discover')
  await carol.getByRole('listitem').filter({ hasText: title }).first().getByRole('button', { name: 'Request to join' }).click()
  await carol.getByRole('button', { name: 'Send request' }).click()
  await expect(carol.getByRole('dialog')).toBeHidden()

  await alice.goto('/threads?tab=requests')
  await alice.getByRole('listitem').filter({ hasText: title }).getByRole('button', { name: /approve|accept/i }).click()
  await expect(alice.getByRole('listitem').filter({ hasText: title })).toBeHidden()

  await carol.goto(url)
  await expect(carol.getByRole('textbox', { name: 'Message' })).toBeVisible()
})

test('a message can be reacted to, and a connection request declined', async ({ browser }) => {
  test.setTimeout(90_000)
  const alice = await as(browser, 'alice')
  await alice.goto(`/u/${USERS.bob.username}`)
  await alice.getByRole('link', { name: 'Message', exact: true }).click()
  const chat = new URL(await alice.waitForURL(/\/messages\/\d+$/).then(() => alice.url())).pathname
  const text = `React to this ${Date.now()}`
  await alice.getByRole('textbox', { name: 'Message' }).fill(text)
  await alice.getByRole('button', { name: 'Send message' }).click()
  await expect(alice.getByText(text).last()).toBeVisible()

  const bob = await as(browser, 'bob')
  await bob.goto('/messages')
  await bob.getByText(text).first().click()
  await bob.getByRole('button', { name: 'Add reaction' }).last().click()
  await bob.getByRole('menuitem').first().click()
  await expect(bob.getByRole('list', { name: 'Reactions' })).toBeVisible()
  await alice.goto(chat)
  await expect(alice.getByRole('list', { name: 'Reactions' })).toBeVisible()

  const carol = await as(browser, 'carol')
  await carol.goto(`/u/${USERS.bob.username}`)
  await carol.getByRole('button', { name: 'Connect', exact: true }).click()
  await expect(carol.getByRole('button', { name: 'Connect', exact: true })).toBeHidden()
  await bob.goto('/connections?tab=requests')
  await bob.getByRole('button', { name: /decline|reject|ignore/i }).first().click()
  const confirm = bob.getByRole('dialog').getByRole('button', { name: /decline|reject|ignore/i })
  if (await confirm.isVisible().catch(() => false)) await confirm.click()
  await expect(bob.getByText(USERS.carol.name)).toBeHidden()
})

test('signing out ends the session', async ({ browser }) => {
  // A session of its own, so signing out does not revoke the one the other tests share.
  const context = await browser.newContext({ storageState: { cookies: [], origins: [] } })
  opened.push(context)
  const page = await context.newPage()
  await page.goto('/login')
  await page.getByLabel('Username or email').fill(USERS.carol.username)
  await page.getByLabel('Password', { exact: true }).fill(PASSWORD)
  await page.getByRole('button', { name: 'Sign in', exact: true }).click()
  await page.getByRole('button', { name: 'Account menu' }).click()
  await page.getByRole('menuitem', { name: 'Sign out' }).click()
  await expect(page).toHaveURL(/\/login/)
  await page.goto('/bookmarks')
  await expect(page).toHaveURL(/\/login/)
})

test('the AI tools refine a draft and answer a question about a post', async ({ browser }) => {
  const alice = await as(browser, 'alice')
  await alice.goto('/posts/new')
  await alice.getByRole('textbox', { name: /^title/i }).fill('help pls')
  await alice.getByRole('textbox', { name: /^details/i }).fill('dont get it')
  await alice.getByRole('button', { name: 'Refine with AI' }).click()
  await alice.getByRole('dialog').getByRole('button', { name: 'Refine', exact: true }).click()
  await alice.getByRole('button', { name: 'Use this version' }).click()
  await expect(alice.getByRole('textbox', { name: /^title/i })).toHaveValue('A clearer title')

  await alice.getByRole('button', { name: 'Post', exact: true }).click()
  await expect(alice).toHaveURL(/\/posts\/\d+$/)
  await alice.getByRole('button', { name: 'Post options' }).click()
  await alice.getByRole('menuitem', { name: 'Ask Learnora' }).click()
  await alice.getByRole('dialog').getByRole('button', { name: 'Ask', exact: true }).click()
  await expect(alice.getByRole('region', { name: 'Learnora’s answer' })).not.toBeEmpty()
})

test('a request for help reaches a connection, and helpers can be found by subject', async ({ browser }) => {
  const alice = await as(browser, 'alice')
  await alice.goto('/connections')
  await alice.getByRole('button', { name: 'Ask for help' }).click()
  // Only connections whose profile matches are notified; Bob studies Mathematics.
  const subject = 'Mathematics'
  await alice.getByRole('textbox', { name: /^subject/i }).fill(subject)
  await alice.getByRole('button', { name: 'Send request' }).click()
  await expect(alice.getByRole('dialog')).toBeHidden()

  const bob = await as(browser, 'bob')
  await bob.goto('/notifications')
  await bob.getByText(/Help needed with Mathematics/).first().click()
  await expect(bob).toHaveURL(/\/connections\/help\/\d+$/)
  await expect(bob.getByText(subject).first()).toBeVisible()

  await alice.goto('/connections')
  await alice.getByRole('button', { name: 'Find a helper' }).click()
  await alice.getByRole('dialog').getByRole('textbox', { name: /^subject/i }).fill('Mathematics')
  await alice.getByRole('dialog').getByRole('button', { name: 'Search' }).click()
  await expect(alice.getByRole('dialog').getByText(USERS.bob.name)).toBeVisible()
})
