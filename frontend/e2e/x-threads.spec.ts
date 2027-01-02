import type { Page } from '@playwright/test'
import { connect, expect, test, type Student } from './support/students'

const stamp = () => Math.random().toString(36).slice(2, 7)
const box = (page: Page) => page.getByRole('textbox', { name: 'Message', exact: true })
const bubble = (page: Page, text: string) => page.getByRole('log').getByRole('listitem').filter({ hasText: text })
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64')

async function send(page: Page, text: string) {
  await box(page).fill(text)
  await page.getByRole('button', { name: 'Send message' }).click()
  await expect(bubble(page, text)).toBeVisible()
}

async function option(page: Page, item: string) {
  await page.getByRole('button', { name: 'Thread options' }).click()
  await page.getByRole('menuitem', { name: item }).click()
}

async function action(page: Page, text: string, item: string) {
  await bubble(page, text).getByRole('button', { name: 'Message actions' }).click()
  await page.getByRole('menuitem', { name: item }).click()
}

async function makeThread(owner: Student, title: string, extra: Record<string, unknown> = {}) {
  const res = await owner.api.post<{ thread_id?: number; thread?: { id: number } }>('/student/threads/create-standalone', {
    name: title, title, description: 'Study group', max_members: 10, requires_approval: false, ...extra,
  })
  return res.thread_id ?? res.thread!.id
}

test('create with a member, then ask to join: approve, decline and cancel', async ({ student }) => {
  const owner = await student('Group Owner')
  const ben = await student('Group Ben')
  const carol = await student('Group Carol')
  const dee = await student('Group Dee')
  const eve = await student('Group Eve')
  await connect(owner, ben)
  const title = `Approval group ${stamp()}`

  await owner.page.goto('/threads/new')
  await owner.page.getByLabel('Title').fill(title)
  await owner.page.getByRole('checkbox', { name: /Group Ben/ }).check()
  await owner.page.getByRole('button', { name: 'Create thread' }).click()
  await expect(owner.page.getByRole('heading', { name: title })).toBeVisible()
  const url = new URL(owner.page.url()).pathname

  await ben.page.goto('/threads')
  await expect(ben.page.getByRole('link', { name: title }).first()).toBeVisible()

  for (const who of [carol, dee, eve]) {
    await who.page.goto(url)
    await who.page.getByRole('button', { name: 'Request to join' }).click()
    await who.page.getByLabel('Message').fill('Please let me in')
    await who.page.getByRole('button', { name: 'Send request' }).click()
    await expect(who.page.getByRole('button', { name: 'Requested' })).toBeVisible()
  }

  await eve.page.goto('/threads?tab=requests')
  await eve.page.getByRole('button', { name: 'Cancel request' }).click()
  await expect(eve.page.getByText('No pending requests')).toBeVisible()

  await owner.page.goto('/threads?tab=requests')
  const row = (name: string) => owner.page.getByRole('listitem').filter({ hasText: name })
  await expect(row('Group Eve')).toBeHidden()
  await row('Group Carol').getByRole('button', { name: 'Approve' }).click()
  await expect(row('Group Carol')).toBeHidden()
  await row('Group Dee').getByRole('button', { name: 'Decline' }).click()
  await expect(owner.page.getByText('Nothing to review')).toBeVisible()

  await carol.page.goto(url)
  await expect(box(carol.page)).toBeVisible()
  await dee.page.goto(url)
  await expect(box(dee.page)).toBeHidden()
})

test('invites can be accepted and declined', async ({ student }) => {
  const owner = await student('Invite Owner')
  const yes = await student('Invite Yes')
  const no = await student('Invite No')
  await connect(owner, yes)
  await connect(owner, no)
  const title = `Invite group ${stamp()}`
  const id = await makeThread(owner, title)
  await owner.api.post(`/student/threads/${id}/invite/${yes.id}`, {})
  await owner.api.post(`/student/threads/${id}/invite/${no.id}`, {})

  await yes.page.goto('/threads?tab=invites')
  await yes.page.getByRole('button', { name: 'Accept' }).click()
  await expect(yes.page.getByRole('button', { name: 'Accept' })).toBeHidden()
  await yes.page.goto(`/threads/${id}`)
  await expect(box(yes.page)).toBeVisible()

  await no.page.goto('/threads?tab=invites')
  await no.page.getByRole('button', { name: 'Decline' }).click()
  await expect(no.page.getByText('No invites')).toBeVisible()
  await no.page.reload()
  await expect(no.page.getByText('No invites')).toBeVisible()
})

test('chat: reply, react, edit, delete, pin, search, attach and summarise', async ({ student }) => {
  const owner = await student('Room Owner')
  const ben = await student('Room Ben')
  await connect(owner, ben)
  const id = await makeThread(owner, `Room ${stamp()}`, { member_ids: [ben.id] })
  await owner.page.goto(`/threads/${id}`)
  await ben.page.goto(`/threads/${id}`)

  await send(owner.page, 'limits on Friday')
  await expect(bubble(ben.page, 'limits on Friday')).toBeVisible()
  await box(ben.page).pressSequentially('agreed')
  await expect(owner.page.getByText('Room Ben is typing…')).toBeVisible()
  await box(ben.page).fill('')

  await action(ben.page, 'limits on Friday', 'Reply')
  await send(ben.page, 'count me in')
  await expect(bubble(owner.page, 'count me in')).toContainText('limits on Friday')

  await bubble(ben.page, 'limits on Friday').first().getByRole('button', { name: 'Add reaction' }).click()
  await ben.page.getByRole('menuitem', { name: /^React with/ }).first().click()
  const theirs = bubble(owner.page, 'limits on Friday').first().getByRole('list', { name: 'Reactions' })
  await expect(theirs).toBeVisible()
  await bubble(ben.page, 'limits on Friday').first().getByRole('list', { name: 'Reactions' }).getByRole('button').click()
  await expect(theirs).toBeHidden()

  await action(ben.page, 'count me in', 'Edit')
  await ben.page.getByRole('textbox', { name: 'Edit message' }).fill('count me in at noon')
  await ben.page.getByRole('button', { name: 'Save' }).click()
  await expect(bubble(owner.page, 'count me in at noon')).toContainText('edited')

  await action(owner.page, 'count me in at noon', 'Pin')
  await expect(ben.page.getByRole('button', { name: 'Pinned messages, 1' })).toBeVisible()
  await ben.page.getByRole('button', { name: 'Pinned messages, 1' }).click()
  await expect(ben.page.getByRole('dialog').getByText('count me in at noon')).toBeVisible()
  await ben.page.keyboard.press('Escape')
  await action(owner.page, 'count me in at noon', 'Unpin')
  await expect(ben.page.getByRole('button', { name: /^Pinned messages/ })).toBeHidden()

  await owner.page.getByLabel('Attach files').setInputFiles({ name: 'plan.txt', mimeType: 'text/plain', buffer: Buffer.from('plan') })
  await send(owner.page, 'the plan')
  await expect(ben.page.getByRole('link', { name: /plan\.txt/ })).toBeVisible()

  await option(ben.page, 'Search')
  await ben.page.getByRole('textbox', { name: 'Search messages' }).fill('noon')
  await ben.page.getByRole('dialog').getByRole('button', { name: 'Search' }).click()
  await expect(ben.page.getByRole('dialog').getByText('count me in at noon')).toBeVisible()
  await ben.page.keyboard.press('Escape')

  await option(owner.page, 'Meeting notes')
  await owner.page.getByRole('button', { name: 'Generate notes' }).click()
  await expect(owner.page.getByRole('dialog').getByText('The group planned revision.')).toBeVisible()
  await expect(owner.page.getByRole('dialog').getByText('Meet on Friday')).toBeVisible()
  await owner.page.keyboard.press('Escape')

  await action(ben.page, 'count me in at noon', 'Delete')
  await ben.page.getByRole('alertdialog').getByRole('button', { name: 'Delete' }).click()
  await expect(owner.page.getByRole('log').getByText('count me in at noon')).toBeHidden()
  await owner.page.reload()
  await expect(bubble(owner.page, 'the plan')).toBeVisible()
  await expect(owner.page.getByRole('log').getByText('count me in at noon')).toBeHidden()
})

test('members: add, make moderator, demote, remove and leave', async ({ student }) => {
  const owner = await student('Roster Owner')
  const ben = await student('Roster Ben')
  const carol = await student('Roster Carol')
  await connect(owner, ben)
  await connect(owner, carol)
  const id = await makeThread(owner, `Roster ${stamp()}`)
  const { page } = owner
  await page.goto(`/threads/${id}`)

  await option(page, 'Add people')
  await page.getByRole('checkbox', { name: /Roster Ben/ }).check()
  await page.getByRole('checkbox', { name: /Roster Carol/ }).check()
  await page.getByRole('button', { name: 'Add 2' }).click()
  await expect(page.getByText('3 members')).toBeVisible()

  await option(page, 'Members')
  const dialog = page.getByRole('dialog')
  await dialog.getByRole('button', { name: 'Make moderator Roster Ben' }).click()
  await expect(dialog.getByRole('button', { name: 'Remove moderator role from Roster Ben' })).toBeVisible()
  await ben.page.goto(`/threads/${id}`)
  await ben.page.getByRole('button', { name: 'Thread options' }).click()
  await expect(ben.page.getByRole('menuitem', { name: 'Add people' })).toBeVisible()
  await ben.page.keyboard.press('Escape')
  await dialog.getByRole('button', { name: 'Remove moderator role from Roster Ben' }).click()
  await expect(dialog.getByRole('button', { name: 'Make moderator Roster Ben' })).toBeVisible()

  await dialog.getByRole('button', { name: 'Remove Roster Carol' }).click()
  await page.getByRole('alertdialog').getByRole('button', { name: 'Remove' }).click()
  await expect(dialog.getByText('Roster Carol')).toBeHidden()
  await carol.page.goto(`/threads/${id}`)
  await expect(box(carol.page)).toBeHidden()

  await ben.page.reload()
  await option(ben.page, 'Leave thread')
  await ben.page.getByRole('alertdialog').getByRole('button', { name: 'Leave' }).click()
  await expect(ben.page).toHaveURL(/\/threads$/)
  await page.reload()
  await expect(page.getByText('1 member', { exact: true })).toBeVisible()
})

test('settings: details, picture, access, ownership transfer and delete', async ({ student }) => {
  const owner = await student('Settings Owner')
  const heir = await student('Settings Heir')
  const outsider = await student('Settings Outsider')
  await connect(owner, heir)
  const title = `Settings ${stamp()}`
  const id = await makeThread(owner, title, { member_ids: [heir.id] })
  const { page } = owner
  await page.goto(`/threads/${id}/settings`)

  await page.getByLabel('Title').fill(`${title} renamed`)
  await page.getByLabel('Tags').fill('calculus, limits')
  await page.getByRole('button', { name: 'Save changes' }).click()
  await expect(page.getByText('Thread updated')).toBeVisible()
  await page.getByLabel('Choose a thread picture').setInputFiles({ name: 'dot.png', mimeType: 'image/png', buffer: PNG })
  await expect(page.getByText('Picture updated')).toBeVisible()
  await page.reload()
  await expect(page.getByLabel('Title')).toHaveValue(`${title} renamed`)
  await expect(page.getByLabel('Tags')).toHaveValue('calculus, limits')

  const openSwitch = page.getByRole('switch', { name: 'Open to new members' })
  await openSwitch.click()
  await expect(openSwitch).not.toBeChecked()
  await outsider.page.goto(`/threads/${id}`)
  await expect(outsider.page.getByText('This thread is closed to new members.')).toBeVisible()
  await openSwitch.click()
  await expect(openSwitch).toBeChecked()
  const approve = page.getByRole('switch', { name: 'Approve new members' })
  await approve.click()
  await expect(approve).toBeChecked()
  await outsider.page.reload()
  await expect(outsider.page.getByRole('button', { name: 'Request to join' })).toBeVisible()

  await page.getByRole('combobox', { name: 'New owner' }).click()
  await page.getByRole('option', { name: /Settings Heir/ }).click()
  await page.getByRole('button', { name: 'Transfer ownership' }).click()
  await page.getByRole('alertdialog').getByRole('button', { name: 'Transfer' }).click()
  await expect(page).toHaveURL(new RegExp(`/threads/${id}$`))
  await page.goto(`/threads/${id}/settings`)
  await expect(page.getByText('Only the owner can change settings')).toBeVisible()

  await heir.page.goto(`/threads/${id}/settings`)
  await heir.page.getByRole('button', { name: 'Delete thread' }).click()
  await heir.page.getByRole('dialog').getByRole('textbox').fill(`${title} renamed`)
  await heir.page.getByRole('button', { name: 'Delete forever' }).click()
  await expect(heir.page).toHaveURL(/\/threads$/)
  await page.goto(`/threads/${id}`)
  await expect(box(page)).toBeHidden()
})
