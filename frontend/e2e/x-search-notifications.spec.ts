import type { Page } from '@playwright/test'
import { expect, test, type Student } from './support/students'

const word = () => `zq${Math.random().toString(36).slice(2, 8)}`

async function makePost(author: Student, title: string, extra: Record<string, unknown> = {}) {
  const res = await author.api.post<{ post: { id: number } }>('/student/posts/create', { title, text_content: `Body of ${title}`, post_type: 'question', ...extra })
  return res.post.id
}

async function clearAll(page: Page) {
  await expect(page.getByRole('list', { name: 'Notifications' })).toBeVisible()
  await page.getByRole('button', { name: 'Clear all' }).click()
  await page.getByRole('alertdialog').getByRole('button', { name: 'Clear all' }).click()
  await expect(page.getByText('No notifications')).toBeVisible()
}

test('search finds posts, people and threads; tabs, filters, suggestions and history work', async ({ student }) => {
  const token = word()
  const author = await student(`${token} Person`)
  const seeker = await student('Search Seeker')
  await makePost(author, `${token} question`)
  await author.api.post('/student/threads/create-standalone', { name: `${token} group`, title: `${token} group`, description: 'Study group', max_members: 5, requires_approval: false })

  const { page } = seeker
  await page.goto('/search')
  const box = page.getByRole('searchbox', { name: 'Search', exact: true })
  await box.fill(token)
  await expect(page.getByRole('list', { name: 'Suggestions' })).toBeVisible()
  await box.press('Enter')
  await expect(page.getByRole('region', { name: 'Posts' }).getByRole('link', { name: `${token} question` })).toBeVisible()
  await expect(page.getByRole('region', { name: 'People' }).getByText(`${token} Person`).first()).toBeVisible()
  await expect(page.getByRole('region', { name: 'Threads' }).getByText(`${token} group`).first()).toBeVisible()

  await page.getByRole('tab', { name: 'Posts' }).click()
  const posts = page.getByRole('list', { name: 'Post results' })
  await expect(posts.getByRole('link', { name: `${token} question` })).toBeVisible()
  await page.getByRole('combobox', { name: 'Status' }).click()
  await page.getByRole('option', { name: 'Solved', exact: true }).click()
  await expect(page.getByText(`No results for “${token}”`)).toBeVisible()
  await page.getByRole('combobox', { name: 'Status' }).click()
  await page.getByRole('option', { name: 'Unsolved' }).click()
  await expect(posts.getByRole('link', { name: `${token} question` })).toBeVisible()
  for (const sort of ['Most relevant', 'Most popular', 'Trending']) {
    await page.getByRole('combobox', { name: 'Sort' }).click()
    await page.getByRole('option', { name: sort }).click()
    await expect(posts.getByRole('link', { name: `${token} question` })).toBeVisible()
  }

  await page.getByRole('tab', { name: 'People' }).click()
  const people = page.getByRole('list', { name: 'People results' })
  await expect(people.getByText(`${token} Person`).first()).toBeVisible()
  for (const sort of ['Highest reputation', 'Name', 'Recently active']) {
    await page.getByRole('combobox', { name: 'Sort' }).click()
    await page.getByRole('option', { name: sort }).click()
    await expect(people.getByText(`${token} Person`).first()).toBeVisible()
  }
  await page.getByRole('combobox', { name: 'Department' }).click()
  await page.getByRole('option', { name: 'History' }).click()
  await expect(people.getByText(`${token} Person`).first()).toBeVisible()

  await page.getByRole('tab', { name: 'Threads' }).click()
  await page.getByRole('checkbox', { name: 'Only threads that are open to join' }).click()
  await expect(page.getByRole('checkbox', { name: 'Only threads that are open to join' })).toBeChecked()
  await expect(page.getByRole('list', { name: 'Thread results' }).getByText(`${token} group`).first()).toBeVisible()

  await page.getByRole('button', { name: 'Clear search' }).click()
  const recent = page.getByRole('region', { name: 'Recent searches' })
  await expect(recent.getByRole('button', { name: token })).toBeVisible()
  await recent.getByRole('button', { name: token }).click()
  await expect(page).toHaveURL(new RegExp(`q=${token}`))
  await page.getByRole('button', { name: 'Clear search' }).click()
  await recent.getByRole('button', { name: 'Clear', exact: true }).click()
  await expect(recent).toBeHidden()
  await page.reload()
  await expect(recent).toBeHidden()
})

test('tags list, filter and tag page', async ({ student }) => {
  const tag = word()
  const author = await student('Tag Author')
  await makePost(author, `Tagged ${tag}`, { tags: [tag] })
  const { page } = author
  await page.goto('/tags')
  await page.getByRole('searchbox', { name: 'Filter tags' }).fill(tag)
  await page.getByRole('list', { name: 'Tags' }).getByRole('link', { name: new RegExp(tag) }).click()
  await expect(page.getByRole('heading', { name: `#${tag}` })).toBeVisible()
  await expect(page.getByRole('link', { name: `Tagged ${tag}` })).toBeVisible()
})

test('notifications arrive live, filter, open, delete, mark all read and clear', async ({ student }) => {
  const owner = await student('Notified Owner')
  const fan = await student('Busy Fan')
  const id = await makePost(owner, `Watched ${word()}`)
  const { page } = owner
  await page.goto('/notifications')
  await clearAll(page)

  await fan.api.post('/student/comments/create', { post_id: id, text_content: 'Nice question' })
  await fan.api.post(`/student/connections/request/${owner.id}`, {})
  const list = page.getByRole('list', { name: 'Notifications' })
  // Delivered over the socket, without a reload.
  await expect(list.getByRole('listitem')).toHaveCount(2)
  await expect(page.getByText('2 unread')).toBeVisible()

  await page.getByRole('button', { name: 'Connections', exact: true }).click()
  await expect(list.getByRole('listitem')).toHaveCount(1)
  await page.getByRole('button', { name: 'Homework', exact: true }).click()
  await expect(page.getByText('No notifications')).toBeVisible()
  await page.getByRole('button', { name: 'All', exact: true }).click()
  await expect(list.getByRole('listitem')).toHaveCount(2)

  // Opening one marks it read and goes to what it is about.
  await list.getByRole('button', { name: /^Unread\./ }).filter({ hasText: /comment/i }).click()
  await expect(page).toHaveURL(new RegExp(`/posts/${id}`))
  await page.goto('/notifications')
  await expect(page.getByText('1 unread')).toBeVisible()
  await page.getByRole('checkbox', { name: 'Unread only' }).click()
  await expect(page.getByRole('checkbox', { name: 'Unread only' })).toBeChecked()
  await expect(list.getByRole('listitem')).toHaveCount(1)
  await page.getByRole('button', { name: 'Mark all read' }).click()
  await expect(page.getByText('Nothing unread')).toBeVisible()
  await page.getByRole('checkbox', { name: 'Unread only' }).click()
  await expect(page.getByRole('checkbox', { name: 'Unread only' })).not.toBeChecked()
  await expect(list.getByRole('listitem')).toHaveCount(2)

  await list.getByRole('button', { name: /^Delete notification/ }).first().click()
  await expect(list.getByRole('listitem')).toHaveCount(1)
  await page.getByRole('button', { name: 'Clear all' }).click()
  await page.getByRole('alertdialog').getByRole('button', { name: 'Clear all' }).click()
  await expect(page.getByText('No notifications')).toBeVisible()
  await page.reload()
  await expect(page.getByText('No notifications')).toBeVisible()
})

test('notification settings persist and switching off stops new ones', async ({ student }) => {
  const owner = await student('Quiet Owner')
  const fan = await student('Loud Fan')
  const id = await makePost(owner, `Quiet ${word()}`)
  const { page } = owner
  await page.goto('/notifications')
  await clearAll(page)
  await page.goto('/notifications/settings')
  await page.getByRole('switch', { name: 'Sound' }).click()
  await page.getByRole('switch', { name: 'Notifications' }).click()
  await expect(page.getByRole('switch', { name: 'Notifications' })).not.toBeChecked()
  await page.reload()
  await expect(page.getByRole('switch', { name: 'Notifications' })).not.toBeChecked()

  await fan.api.post('/student/comments/create', { post_id: id, text_content: 'Are you there?' })
  await page.goto('/notifications')
  await expect(page.getByText('No notifications')).toBeVisible()
})
