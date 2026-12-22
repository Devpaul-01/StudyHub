import { expect, test, type Page } from '@playwright/test'
import { USERS } from './support/users'

test.use({ storageState: USERS.alice.state })

const GATEWAY = 'http://localhost:4010'
interface Recorded { stream: boolean; messages: { role: string; text: string; images: number }[] }

test.beforeEach(async ({ request }) => {
  await request.delete(`${GATEWAY}/__requests`)
})

const box = (page: Page) => page.getByRole('textbox', { name: 'Message Learnora' })
const send = async (page: Page, text: string) => {
  await box(page).fill(text)
  await page.getByRole('button', { name: 'Send' }).click()
}
/** Open a fresh conversation, send the first message, and wait until the app has moved to /learnora/:id. */
async function startChat(page: Page, text: string) {
  await page.goto('/learnora')
  await send(page, text)
  await page.waitForURL(/\/learnora\/\d+$/)
}

test('a new chat streams the reply, opens the saved conversation and keeps it after a reload', async ({ page }) => {
  await page.goto('/learnora')
  await expect(page.getByText('Ask Learnora anything')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Send' })).toBeDisabled()

  await send(page, 'What is an eigenvalue?')
  // the reply arrives from the gateway through the backend as a live stream
  await expect(page.getByText(/Echo: .*What is an eigenvalue\?/)).toBeVisible()
  await page.waitForURL(/\/learnora\/\d+$/)
  await expect(page.getByText('That is the whole answer.')).toBeVisible()

  await page.reload()
  await expect(page.getByText('What is an eigenvalue?').first()).toBeVisible()
  await expect(page.getByText(/That is the whole answer\./)).toBeVisible()
  // the conversation is in the list, and the quota went down
  await expect(page.getByRole('navigation', { name: 'Conversations' }).getByRole('link').first()).toBeVisible()
  await expect(page.getByText(/\d+ of 50 messages left today/)).toBeVisible()
})

test('Stop ends the reply without an error, keeps what was written, and Continue resumes it', async ({ page, request }) => {
  await startChat(page, 'Warm up')
  await send(page, 'Tell me everything [slow]')
  await expect(page.getByText(/word3\b/)).toBeVisible()
  await page.getByRole('button', { name: 'Stop' }).click()

  await expect(page.getByRole('button', { name: 'Send' })).toBeVisible()
  await expect(page.getByRole('alert')).toHaveCount(0)
  await expect(page.getByText('The last reply was cut short.')).toBeVisible()
  const partial = await page.getByText(/word1\b/).first().textContent()
  expect(partial).toBeTruthy()
  expect(partial).not.toContain('word80')

  await request.delete(`${GATEWAY}/__requests`)
  await page.getByRole('button', { name: 'Continue the reply' }).click()
  await expect(page.getByText('The last reply was cut short.')).toBeHidden({ timeout: 20_000 })
  // the model was asked to carry on from what it had already written
  const calls = (await (await request.get(`${GATEWAY}/__requests`)).json()) as Recorded[]
  expect(calls.length).toBeGreaterThan(0)
  expect(calls.at(-1)!.messages.at(-2)?.role).toBe('assistant')
})

test('a reply the model cuts short can be continued', async ({ page }) => {
  await startChat(page, 'Short one [length]')
  await expect(page.getByText(/This reply stops half way through/)).toBeVisible()
  await expect(page.getByText('The last reply was cut short.')).toBeVisible()
  await page.getByRole('button', { name: 'Continue the reply' }).click()
  await expect(page.getByText('The last reply was cut short.')).toBeHidden()
})

test('an attached file reaches the model, and shows with the message', async ({ page, request }) => {
  await page.goto('/learnora')
  await page.getByLabel('Attach files').setInputFiles({ name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('SECRET-CONTENT-123 about matrices') })
  await expect(page.getByRole('button', { name: 'Remove notes.txt' })).toBeVisible()
  await send(page, 'Summarise my notes')
  await page.waitForURL(/\/learnora\/\d+$/)
  await expect(page.getByText(/Echo: /)).toBeVisible()

  const calls = (await (await request.get(`${GATEWAY}/__requests`)).json()) as Recorded[]
  const sent = JSON.stringify(calls.filter((c) => c.stream))
  expect(sent).toContain('SECRET-CONTENT-123')
  // the stored message lists the attachment
  await page.reload()
  await expect(page.getByRole('link', { name: 'notes.txt' })).toBeVisible()
})

test('unsupported files and more than five files are refused before sending', async ({ page }) => {
  await page.goto('/learnora')
  await page.getByLabel('Attach files').setInputFiles({ name: 'virus.exe', mimeType: 'application/octet-stream', buffer: Buffer.from('MZ') })
  await expect(page.getByRole('alert')).toContainText(/isn’t a supported file type/)
  await page.getByLabel('Attach files').setInputFiles(Array.from({ length: 6 }, (_, i) => ({ name: `f${i}.txt`, mimeType: 'text/plain', buffer: Buffer.from('x') })))
  await expect(page.getByText(/up to 5 files/)).toBeVisible()
})

test('when the model fails before answering, the message is not kept and Try again is offered', async ({ page }) => {
  await page.goto('/learnora')
  await send(page, 'This will break [fail]')
  const alert = page.getByRole('alert')
  await expect(alert).toBeVisible({ timeout: 30_000 })
  await expect(alert.getByRole('button', { name: /try again/i })).toBeVisible()
  // nothing was saved: we are still on the empty new-chat screen
  await expect(page).toHaveURL(/\/learnora$/)
})

test('a second message while a reply is being written is refused with a clear message', async ({ page, context }) => {
  await startChat(page, 'Warm up')
  const url = page.url()
  await send(page, 'Long answer please [slow]')
  await expect(page.getByText(/word2\b/)).toBeVisible()

  // The same person has the conversation open in another tab and tries to send there.
  const other = await context.newPage()
  await other.goto(url)
  await send(other, 'Me too')
  await expect(other.getByRole('alert')).toContainText(/already being written/i)
  await other.close()
  await page.getByRole('button', { name: 'Stop' }).click()
})

test('rename, clear and delete a conversation', async ({ page }) => {
  await startChat(page, 'Housekeeping')
  const menu = page.getByRole('button', { name: 'Conversation actions' })

  await menu.click()
  await page.getByRole('menuitem', { name: /rename/i }).click()
  const dialog = page.getByRole('dialog', { name: 'Rename conversation' })
  await dialog.getByLabel('Title').fill('My renamed chat')
  await dialog.getByRole('button', { name: 'Save' }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'My renamed chat' })).toBeVisible()
  await page.reload()
  await expect(page.getByRole('heading', { level: 1, name: 'My renamed chat' })).toBeVisible()

  await menu.click()
  await page.getByRole('menuitem', { name: /clear history/i }).click()
  await page.getByRole('alertdialog').getByRole('button', { name: 'Clear history' }).click()
  await expect(page.getByText('Ask Learnora anything')).toBeVisible()

  await menu.click()
  await page.getByRole('menuitem', { name: /delete conversation/i }).click()
  await page.getByRole('alertdialog').getByRole('button', { name: 'Delete' }).click()
  await expect(page).toHaveURL(/\/learnora$/)
  await expect(page.getByRole('navigation', { name: 'Conversations' }).getByText('My renamed chat')).toHaveCount(0)
})

test('someone else’s conversation is not found', async ({ page }) => {
  await page.goto('/learnora/999999')
  await expect(page.getByText('Conversation not found')).toBeVisible()
})

test('the old Learnora page address lands on the app', async ({ page }) => {
  await page.goto('/student/learnora/')
  await expect(page).toHaveURL(/\/learnora$/)
})

test.describe('on a phone', () => {
  test.use({ viewport: { width: 390, height: 844 } })

  test('a new chat can be started from the conversation list, and the list is reachable again', async ({ page }) => {
    await page.goto('/learnora')
    await page.getByRole('link', { name: 'New chat' }).click()
    await expect(box(page)).toBeVisible()
    await send(page, 'Question from my phone')
    await page.waitForURL(/\/learnora\/\d+$/)
    await expect(page.getByText(/That is the whole answer\./)).toBeVisible()

    await page.getByRole('link', { name: 'All conversations' }).click()
    await expect(page.getByRole('navigation', { name: 'Conversations' })).toBeVisible()
    await expect(box(page)).toBeHidden()
  })

  test('a link about a post opens the chat directly', async ({ page }) => {
    await page.goto('/learnora?post=1')
    await expect(box(page)).toBeVisible()
  })
})
