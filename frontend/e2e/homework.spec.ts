import { expect, test, type Page } from '@playwright/test'
import { signedIn } from './support/session'
import { USERS } from './support/users'

test.use({ storageState: USERS.alice.state })

const pad = (n: number) => String(n).padStart(2, '0')
/** A `datetime-local` value a few days from now, in the browser's local time. */
const inDays = (days: number) => {
  const d = new Date(Date.now() + days * 86_400_000)
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`
}
const unique = (label: string) => `${label} ${Date.now().toString(36)}`

async function addAssignment(page: Page, title: string, opts: { share?: boolean; subject?: string } = {}) {
  await page.getByRole('button', { name: 'New assignment' }).first().click()
  const dialog = page.getByRole('dialog', { name: 'New assignment' })
  await dialog.getByLabel(/^Title/).fill(title)
  await dialog.getByLabel('Subject').fill(opts.subject ?? 'Calculus')
  await dialog.getByLabel(/^Due/).fill(inDays(3))
  if (opts.share) await dialog.getByRole('checkbox', { name: /ask my connections/i }).click()
  await dialog.getByRole('button', { name: 'Add assignment' }).click()
  await expect(dialog).toBeHidden()
}

const card = (page: Page, title: string) => page.getByRole('listitem').filter({ hasText: title })

test('adding an assignment shows it with its urgency; start, complete and delete work', async ({ page }) => {
  const title = unique('Problem set')
  await page.goto('/homework')
  await addAssignment(page, title)

  const c = card(page, title)
  await expect(c).toBeVisible()
  await expect(c.getByText('Not started')).toBeVisible()
  await expect(c.getByText('Due this week')).toBeVisible()

  await c.getByRole('button', { name: 'Start' }).click()
  await expect(c.getByText('In progress')).toBeVisible()
  await c.getByRole('button', { name: 'Mark complete' }).click()
  await expect(card(page, title)).toHaveCount(0) // leaves the Active list

  await page.getByRole('combobox', { name: 'Show' }).click()
  await page.getByRole('option', { name: 'Completed' }).click()
  await expect(card(page, title).getByText('Completed')).toBeVisible()

  await card(page, title).getByRole('button', { name: /more actions/i }).click()
  await page.getByRole('menuitem', { name: /delete/i }).click()
  await page.getByRole('alertdialog').getByRole('button', { name: 'Delete' }).click()
  await expect(card(page, title)).toHaveCount(0)
})

test('an assignment cannot be added without a title or with a date in the past', async ({ page }) => {
  await page.goto('/homework')
  await page.getByRole('button', { name: 'New assignment' }).first().click()
  const dialog = page.getByRole('dialog', { name: 'New assignment' })
  await dialog.getByRole('button', { name: 'Add assignment' }).click()
  await expect(dialog.getByText('Give the assignment a title')).toBeVisible()
  await dialog.getByLabel(/^Title/).fill('Too late')
  await dialog.getByLabel(/^Due/).fill('2001-01-01T08:00')
  await dialog.getByRole('button', { name: 'Add assignment' }).click()
  await expect(dialog.getByText('Choose a time in the future')).toBeVisible()
})

test('editing an assignment keeps its due time', async ({ page }) => {
  const title = unique('Editable')
  await page.goto('/homework')
  await addAssignment(page, title)
  await card(page, title).getByRole('button', { name: /more actions/i }).click()
  await page.getByRole('menuitem', { name: 'Edit' }).click()
  const dialog = page.getByRole('dialog', { name: 'Edit assignment' })
  const due = await dialog.getByLabel(/^Due/).inputValue()
  expect(due).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/)
  await dialog.getByLabel(/^Title/).fill(`${title} (revised)`)
  await dialog.getByRole('button', { name: 'Save changes' }).click()
  await expect(card(page, `${title} (revised)`)).toBeVisible()
  // reopening shows the same due time: the server's UTC value converts back to the same local time
  await card(page, `${title} (revised)`).getByRole('button', { name: /more actions/i }).click()
  await page.getByRole('menuitem', { name: 'Edit' }).click()
  await expect(page.getByRole('dialog', { name: 'Edit assignment' }).getByLabel(/^Due/)).toHaveValue(due)
})

test('two students: ask for help, offer it, solve it, review it, and the reaction is counted', async ({ page, browser, baseURL }) => {
  const title = unique('Eigenvalues')
  const bob = await signedIn(browser, 'bob', baseURL as string)
  try {
    // Alice shares an assignment with her connections.
    await page.goto('/homework')
    await addAssignment(page, title, { share: true, subject: 'Linear algebra' })
    await expect(card(page, title)).toBeVisible()

    // Bob sees it in the help feed and offers to help; the help request opens.
    await bob.page.goto('/homework?tab=feed')
    const bobCard = bob.page.getByRole('listitem').filter({ hasText: title })
    await expect(bobCard).toBeVisible()
    await bobCard.getByRole('button', { name: 'Offer to help' }).click()
    const bobDialog = bob.page.getByRole('dialog', { name: title })
    await expect(bobDialog).toBeVisible()
    await expect(bob.page).toHaveURL(/submission=\d+/)

    // He must write something before sending.
    await bobDialog.getByRole('button', { name: 'Send solution' }).click()
    await expect(bobDialog.getByText('Write your solution first.')).toBeVisible()
    await bobDialog.getByLabel(/your solution/i).fill('Solve det(A - λI) = 0 and read off the roots.')
    await bobDialog.getByRole('button', { name: 'Send solution' }).click()
    await expect(bobDialog.getByText('Solution sent')).toBeVisible()

    // Alice sees the helper on her assignment and reviews the solution.
    await page.reload()
    await card(page, title).getByRole('button', { name: /more actions/i }).click()
    await page.getByRole('menuitem', { name: /see helpers/i }).click()
    const helpers = page.getByRole('dialog', { name: 'Helpers' })
    await expect(helpers.getByRole('link', { name: USERS.bob.name })).toBeVisible()
    await helpers.getByRole('button', { name: 'Open' }).click()

    const review = page.getByRole('dialog', { name: title })
    await expect(review.getByText('Solve det(A - λI) = 0 and read off the roots.')).toBeVisible()
    await review.getByLabel(/feedback for your helper/i).fill('Clear and quick, thank you!')
    await review.getByRole('combobox', { name: /reaction/i }).click()
    await page.getByRole('option', { name: 'Mind blown' }).click()
    await review.getByRole('button', { name: 'Send feedback' }).click()
    await expect(review.getByText('Completed')).toBeVisible()

    // Alice's assignment is complete, and the request is listed as completed on her side.
    await page.goto('/homework?tab=requests')
    await expect(page.getByRole('listitem').filter({ hasText: title }).getByText('Completed')).toBeVisible()

    // Bob sees the feedback, and the Mind Blown reaction shows in his charts (it was never counted before the fix).
    await bob.page.goto('/homework?tab=helping')
    await expect(bob.page.getByRole('listitem').filter({ hasText: title }).getByText('Completed')).toBeVisible()
    await bob.page.goto('/homework?tab=insights')
    const reactions = bob.page.getByRole('listitem').filter({ hasText: /Mind Blown/ })
    await expect(reactions).toContainText('1')
  } finally {
    await bob.close()
  }
})

test('a helper can stop helping, and the requester no longer sees them', async ({ page, browser, baseURL }) => {
  const title = unique('Stop helping')
  const bob = await signedIn(browser, 'bob', baseURL as string)
  try {
    await page.goto('/homework')
    await addAssignment(page, title, { share: true })

    await bob.page.goto('/homework?tab=feed')
    await bob.page.getByRole('listitem').filter({ hasText: title }).getByRole('button', { name: 'Offer to help' }).click()
    const dialog = bob.page.getByRole('dialog', { name: title })
    await dialog.getByRole('button', { name: 'Stop helping' }).click()
    await bob.page.getByRole('alertdialog').getByRole('button', { name: 'Stop helping' }).click()
    await expect(bob.page.getByRole('dialog', { name: title })).toBeHidden()

    await page.reload()
    await card(page, title).getByRole('button', { name: /more actions/i }).click()
    await page.getByRole('menuitem', { name: /see helpers/i }).click()
    await expect(page.getByRole('dialog', { name: 'Helpers' }).getByText('Nobody has offered to help yet.')).toBeVisible()
  } finally {
    await bob.close()
  }
})

test('someone who is not connected cannot see a shared assignment in their help feed', async ({ page, browser, baseURL }) => {
  const title = unique('Connections only')
  const carol = await signedIn(browser, 'carol', baseURL as string)
  try {
    await page.goto('/homework')
    await addAssignment(page, title, { share: true })
    await carol.page.goto('/homework?tab=feed')
    await expect(carol.page.getByText('No one needs help right now')).toBeVisible()
    await expect(carol.page.getByText(title)).toHaveCount(0)
  } finally {
    await carol.close()
  }
})

test('insights show a streak, numbers, charts and champions', async ({ page }) => {
  await page.goto('/homework?tab=insights')
  await expect(page.getByRole('heading', { name: 'Help streak' })).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Your numbers' })).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Last 7 days' })).toBeVisible()
  await expect(page.getByRole('heading', { name: /champions/i })).toBeVisible()
})

test('the activity page lists what connections just did', async ({ page, browser, baseURL }) => {
  const title = unique('Activity')
  const bob = await signedIn(browser, 'bob', baseURL as string)
  try {
    // The feed records "started homework" when someone shares a new assignment with their connections.
    await bob.api.post('/student/assignments', { title, subject: 'Chemistry', due_date: new Date(Date.now() + 2 * 86_400_000).toISOString(), share_for_help: true })

    await page.goto('/activity')
    await expect(page.getByText(new RegExp(`${USERS.bob.name} started ${title}`))).toBeVisible({ timeout: 15_000 })
    await page.getByRole('tab', { name: 'Campus pulse' }).click()
    await expect(page.getByRole('list').getByRole('listitem').first()).toBeVisible()
  } finally {
    await bob.close()
  }
})
