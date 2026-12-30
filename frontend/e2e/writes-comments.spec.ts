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

test('a post with a file can be liked, bookmarked, discussed, edited and deleted', async ({ browser }) => {
  test.setTimeout(90_000)
  const alice = await as(browser, 'alice')
  const title = `Lab notes ${Date.now()}`
  await alice.goto('/posts/new')
  await alice.getByRole('textbox', { name: /^title/i }).fill(title)
  await alice.getByRole('textbox', { name: /^details/i }).fill('Notes attached.')
  await alice.getByLabel('Choose files').setInputFiles({ name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('osmosis') })
  await expect(alice.getByText('notes.txt')).toBeVisible()
  await alice.getByRole('button', { name: 'Post', exact: true }).click()
  await expect(alice).toHaveURL(/\/posts\/\d+$/)
  const url = new URL(alice.url()).pathname
  await expect(alice.getByText('notes.txt').first()).toBeVisible()

  const bob = await as(browser, 'bob')
  await bob.goto(url)
  await bob.getByRole('button', { name: /^Like, / }).click()
  await expect(bob.getByRole('button', { name: /^Unlike, 1/ })).toBeVisible()
  await bob.getByRole('button', { name: 'Bookmark', exact: true }).click()
  await expect(bob.getByRole('button', { name: 'Remove bookmark' })).toBeVisible()
  await bob.getByRole('textbox', { name: 'Add a comment' }).fill('Very helpful, thanks.')
  await bob.locator('form').filter({ has: bob.getByRole('textbox', { name: 'Add a comment' }) }).locator('button[type=submit]').click()
  const comment = bob.getByRole('article', { name: 'Comment by Bob Smith' })
  await expect(comment).toContainText('Very helpful, thanks.')

  await comment.getByRole('button', { name: 'Comment options' }).click()
  await bob.getByRole('menuitem', { name: 'Edit' }).click()
  await bob.getByRole('textbox', { name: 'Edit your comment' }).fill('Very helpful, thank you.')
  await bob.getByRole('button', { name: 'Save', exact: true }).click()
  await expect(comment).toContainText('thank you.')

  await bob.goto('/bookmarks')
  await expect(bob.getByRole('link', { name: title })).toBeVisible()

  await alice.reload()
  const received = alice.getByRole('article', { name: 'Comment by Bob Smith' })
  await received.getByRole('button', { name: 'Reply' }).click()
  await alice.getByRole('textbox', { name: /^Reply to Bob/ }).fill('You are welcome.')
  await alice.locator('form').filter({ has: alice.getByRole('textbox', { name: /^Reply to Bob/ }) }).locator('button[type=submit]').click()
  await expect(alice.getByText('You are welcome.')).toBeVisible()

  await bob.goto(url)
  await comment.getByRole('button', { name: 'Comment options' }).first().click()
  await bob.getByRole('menuitem', { name: 'Delete' }).click()
  await bob.getByRole('button', { name: /^Delete/ }).click()
  await expect(bob.getByText('Very helpful, thank you.')).toBeHidden()

  await alice.getByRole('button', { name: 'Post options' }).click()
  await alice.getByRole('menuitem', { name: 'Edit' }).click()
  await alice.getByRole('textbox', { name: /^title/i }).fill(`${title} (updated)`)
  await alice.getByRole('button', { name: 'Save changes' }).click()
  await expect(alice.getByRole('heading', { name: `${title} (updated)` })).toBeVisible()

  await alice.getByRole('button', { name: 'Post options' }).click()
  await alice.getByRole('menuitem', { name: 'Delete' }).click()
  await alice.getByRole('button', { name: 'Delete post' }).click()
  await expect(alice).not.toHaveURL(new RegExp(`${url}$`))
  await alice.goto(url)
  await expect(alice.getByRole('heading', { name: `${title} (updated)` })).toBeHidden()
})

test('a reported post reaches the moderation queue and can be removed', async ({ browser }) => {
  test.setTimeout(90_000)
  const alice = await as(browser, 'alice')
  const title = `Suspicious offer ${Date.now()}`
  await alice.goto('/posts/new')
  await alice.getByRole('textbox', { name: /^title/i }).fill(title)
  await alice.getByRole('textbox', { name: /^details/i }).fill('Buy exam answers here.')
  await alice.getByRole('button', { name: 'Post', exact: true }).click()
  await expect(alice).toHaveURL(/\/posts\/\d+$/)
  const url = new URL(alice.url()).pathname

  const bob = await as(browser, 'bob')
  await bob.goto(url)
  await bob.getByRole('button', { name: 'Post options' }).click()
  await bob.getByRole('menuitem', { name: 'Report' }).click()
  await bob.getByRole('button', { name: 'Submit report' }).click()
  await expect(bob.getByRole('dialog')).toBeHidden()

  const dana = await as(browser, 'dana')
  await dana.goto('/admin')
  await expect(dana.getByText(new RegExp(title))).toBeVisible()
  await dana.getByRole('button', { name: 'Resolve' }).click()
  await expect(dana.getByText('No reports match this filter.')).toBeVisible()

  await bob.reload()
  await expect(bob.getByRole('heading', { name: title })).toBeHidden()
})
