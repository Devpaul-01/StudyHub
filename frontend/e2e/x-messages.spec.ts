import type { Page } from '@playwright/test'
import { connect, expect, test } from './support/students'

const box = (page: Page) => page.getByRole('textbox', { name: 'Message' })
const bubble = (page: Page, text: string) => page.getByRole('log').getByRole('listitem').filter({ hasText: text })

async function send(page: Page, text: string) {
  await box(page).fill(text)
  await page.getByRole('button', { name: 'Send message' }).click()
  await expect(bubble(page, text)).toBeVisible()
}

async function action(page: Page, text: string, item: string) {
  await bubble(page, text).getByRole('button', { name: 'Message actions' }).click()
  await page.getByRole('menuitem', { name: item }).click()
}

async function option(page: Page, item: string) {
  await page.getByRole('button', { name: 'Conversation options' }).click()
  await page.getByRole('menuitem', { name: item }).click()
}

test('live delivery, typing, read receipts and reactions', async ({ student }) => {
  const ann = await student('Chat Ann')
  const ben = await student('Chat Ben')
  await connect(ann, ben)
  await ann.page.goto(`/messages/${ben.id}`)
  await send(ann.page, 'first hello')
  await expect(bubble(ann.page, 'first hello').getByText('Sent', { exact: true })).toBeAttached()

  await ben.page.goto('/messages')
  const list = ben.page.getByRole('list', { name: 'Conversations' })
  await expect(list.getByLabel('1 unread')).toBeVisible()
  await list.getByRole('link', { name: /Chat Ann/ }).click()
  await expect(bubble(ben.page, 'first hello')).toBeVisible()
  await expect(bubble(ann.page, 'first hello').getByText('Read', { exact: true })).toBeAttached()
  await expect(ann.page.getByRole('region', { name: 'Conversation' }).getByText('Online')).toBeVisible()

  await box(ben.page).pressSequentially('typing now')
  await expect(ann.page.getByText('Chat Ben is typing…')).toBeVisible()
  await ben.page.getByRole('button', { name: 'Send message' }).click()
  await expect(bubble(ann.page, 'typing now')).toBeVisible()

  await bubble(ann.page, 'typing now').getByRole('button', { name: 'Add reaction' }).click()
  await ann.page.getByRole('menuitem', { name: /^React with/ }).first().click()
  await expect(bubble(ben.page, 'typing now').getByRole('list', { name: 'Reactions' })).toBeVisible()
  await ann.page.reload()
  const mine = bubble(ann.page, 'typing now').getByRole('list', { name: 'Reactions' }).getByRole('button')
  await expect(mine).toHaveAttribute('aria-pressed', 'true')
  await mine.click()
  await expect(bubble(ben.page, 'typing now').getByRole('list', { name: 'Reactions' })).toBeHidden()
})

test('attachment, shared media, search, deletes, report and clear', async ({ student }) => {
  const ann = await student('Files Ann')
  const ben = await student('Files Ben')
  await connect(ann, ben)
  await ann.page.goto(`/messages/${ben.id}`)
  await ben.page.goto(`/messages/${ann.id}`)

  await ann.page.getByLabel('Attach files').setInputFiles({ name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('revision notes') })
  await send(ann.page, 'see https://example.org/paper')
  await expect(ben.page.getByRole('link', { name: /notes\.txt/ })).toBeVisible()
  await send(ann.page, 'oops only mine')
  await send(ann.page, 'remove for both')
  await send(ben.page, 'rude words here')

  await option(ann.page, 'Shared media')
  const media = ann.page.getByRole('dialog')
  await expect(media.getByRole('link', { name: /notes\.txt/ })).toBeVisible()
  await media.getByRole('button', { name: /^Links/ }).click()
  await expect(media.getByRole('link', { name: /example\.org/ })).toBeVisible()
  await media.getByRole('button', { name: /^Images/ }).click()
  await expect(media.getByText('Nothing shared yet')).toBeVisible()
  await ann.page.keyboard.press('Escape')

  await option(ann.page, 'Search')
  await ann.page.getByRole('textbox', { name: 'Search messages' }).fill('oops')
  await ann.page.getByRole('dialog').getByRole('button', { name: 'Search' }).click()
  await expect(ann.page.getByRole('dialog').getByText('oops only mine')).toBeVisible()
  await ann.page.keyboard.press('Escape')

  await action(ann.page, 'oops only mine', 'Delete for me')
  await expect(bubble(ann.page, 'oops only mine')).toBeHidden()
  await ann.page.reload()
  await expect(bubble(ann.page, 'remove for both')).toBeVisible()
  await expect(bubble(ann.page, 'oops only mine')).toBeHidden()
  await expect(bubble(ben.page, 'oops only mine')).toBeVisible()

  await action(ann.page, 'remove for both', 'Delete for everyone')
  await ann.page.getByRole('alertdialog').getByRole('button', { name: 'Delete' }).click()
  await expect(ben.page.getByText('This message was deleted')).toBeVisible()
  await expect(ben.page.getByRole('log').getByText('remove for both')).toBeHidden()

  await action(ann.page, 'rude words here', 'Report')
  await ann.page.getByRole('combobox', { name: 'Reason' }).click()
  await ann.page.getByRole('option').first().click()
  await ann.page.getByRole('button', { name: 'Send report' }).click()
  await expect(ann.page.getByRole('dialog')).toBeHidden()

  await option(ann.page, 'Clear conversation')
  await ann.page.getByRole('alertdialog').getByRole('button', { name: 'Clear' }).click()
  await expect(ann.page.getByText('No messages yet')).toBeVisible()
  await ann.page.reload()
  await expect(ann.page.getByText('No messages yet')).toBeVisible()
  await ben.page.reload()
  await expect(bubble(ben.page, 'rude words here')).toBeVisible()
})

test('block from the chat, and conversation search', async ({ student }) => {
  const ann = await student('Block Ann')
  const ben = await student('Block Ben')
  await connect(ann, ben)
  await ann.page.goto('/messages')
  await ann.page.getByRole('searchbox', { name: 'Search conversations' }).fill('nobody-like-this')
  await expect(ann.page.getByRole('link', { name: /Block Ben/ })).toBeHidden()
  await ann.page.getByRole('searchbox', { name: 'Search conversations' }).fill('Block B')
  await ann.page.getByRole('link', { name: /Block Ben/ }).click()
  await send(ann.page, 'before the block')

  await option(ann.page, 'Block')
  await ann.page.getByRole('alertdialog').getByRole('button', { name: 'Block' }).click()
  await expect(ann.page.getByText('Block Ben is blocked')).toBeVisible()
  await expect(box(ann.page)).toBeHidden()

  await ben.page.goto(`/messages/${ann.id}`)
  await expect(ben.page.getByText(/can.t send messages|can.t message/i).first()).toBeVisible()
  await expect(box(ben.page)).toBeHidden()
})
