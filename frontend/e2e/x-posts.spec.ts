import type { Page } from '@playwright/test'
import { expect, test, type Student } from './support/students'

const stamp = () => Math.random().toString(36).slice(2, 7)

async function makePost(author: Student, title: string, type = 'question') {
  const res = await author.api.post<{ post: { id: number } }>('/student/posts/create', { title, text_content: `Body of ${title}`, post_type: type })
  return res.post.id
}

async function choose(page: Page, trigger: string, item: string) {
  await page.getByRole('button', { name: trigger }).first().click()
  await page.getByRole('menuitem', { name: item }).click()
}

test('like, save and follow a post, and undo each', async ({ student }) => {
  const author = await student('Post Author')
  const reader = await student('Post Reader')
  const id = await makePost(author, `Likes ${stamp()}`)
  const { page } = reader
  await page.goto(`/posts/${id}`)

  await page.getByRole('button', { name: 'Like, 0 likes' }).click()
  await expect(page.getByRole('button', { name: 'Unlike, 1 likes' })).toBeVisible()
  await page.getByRole('button', { name: 'Bookmark' }).click()
  await expect(page.getByRole('button', { name: 'Remove bookmark' })).toBeVisible()
  await page.getByRole('button', { name: 'Follow' }).click()
  await expect(page.getByRole('button', { name: 'Following' })).toBeVisible()

  await page.reload()
  await expect(page.getByRole('button', { name: 'Unlike, 1 likes' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Remove bookmark' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Following' })).toBeVisible()

  await page.getByRole('button', { name: 'Unlike, 1 likes' }).click()
  await page.getByRole('button', { name: 'Remove bookmark' }).click()
  await page.getByRole('button', { name: 'Following' }).click()
  await expect(page.getByRole('button', { name: 'Follow', exact: true })).toBeVisible()
  await page.reload()
  await expect(page.getByRole('button', { name: 'Like, 0 likes' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Bookmark' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Follow', exact: true })).toBeVisible()
})

test('comment reactions, solution, and solved state', async ({ student }) => {
  const author = await student('Question Owner')
  const helper = await student('Answer Giver')
  const id = await makePost(author, `Solve ${stamp()}`)
  await helper.api.post('/student/comments/create', { post_id: id, text_content: 'Try the chain rule' })

  const { page } = author
  await page.goto(`/posts/${id}`)
  const comment = page.getByRole('article', { name: 'Comment by Answer Giver' })
  await comment.getByRole('button', { name: 'Like comment, 0 likes' }).click()
  await expect(comment.getByRole('button', { name: 'Unlike comment, 1 likes' })).toBeVisible()
  await comment.getByRole('button', { name: 'Mark as helpful' }).click()
  await expect(comment.getByRole('button', { name: 'Unmark as helpful' })).toBeVisible()

  await choose(page, 'Comment options', 'Mark as solution')
  await expect(comment.getByText('Solution', { exact: true })).toBeVisible()
  await page.reload()
  await expect(comment.getByText('Solution', { exact: true })).toBeVisible()
  await expect(comment.getByRole('button', { name: 'Unlike comment, 1 likes' })).toBeVisible()
  await expect(comment.getByRole('button', { name: 'Unmark as helpful' })).toBeVisible()

  await comment.getByRole('button', { name: 'Unlike comment, 1 likes' }).click()
  await comment.getByRole('button', { name: 'Unmark as helpful' }).click()
  await choose(page, 'Comment options', 'Remove as solution')
  await expect(comment.getByText('Solution', { exact: true })).toBeHidden()
  await page.reload()
  await expect(comment.getByRole('button', { name: 'Like comment, 0 likes' })).toBeVisible()
  await expect(comment.getByText('Solution', { exact: true })).toBeHidden()

  await choose(page, 'Post options', 'Mark as solved')
  await expect(page.getByText('Solved', { exact: true })).toBeVisible()
  await page.reload()
  await expect(page.getByText('Solved', { exact: true })).toBeVisible()
  await choose(page, 'Post options', 'Mark as unsolved')
  await expect(page.getByText('Solved', { exact: true })).toBeHidden()
})

test('bookmark folders: create, note, move, rename, delete, bulk remove', async ({ student }) => {
  const author = await student('Folder Author')
  const reader = await student('Folder Reader')
  const first = `First ${stamp()}`
  const second = `Second ${stamp()}`
  for (const title of [first, second]) {
    const id = await makePost(author, title)
    const { page } = reader
    await page.goto(`/posts/${id}`)
    await page.getByRole('button', { name: 'Bookmark' }).click()
    await expect(page.getByRole('button', { name: 'Remove bookmark' })).toBeVisible()
  }

  const { page } = reader
  await page.goto('/bookmarks')
  const saved = page.getByRole('list', { name: 'Bookmarked posts' })
  await expect(saved.getByRole('link', { name: first })).toBeVisible()

  await page.getByRole('button', { name: `Add note for ${first}` }).click()
  await page.getByRole('dialog').getByLabel('Note').fill('revise before Friday')
  await page.getByRole('dialog').getByRole('button', { name: 'Save' }).click()
  await expect(page.getByText('revise before Friday')).toBeVisible()

  await page.getByRole('button', { name: 'New folder' }).click()
  await page.getByLabel('Folder name').fill('Exams')
  await page.getByRole('button', { name: 'Create' }).click()
  await expect(page.getByRole('tab', { name: /Exams/ })).toBeVisible()

  await page.getByRole('button', { name: 'Select', exact: true }).click()
  await page.getByRole('checkbox', { name: `Select ${first}` }).check()
  await choose(page, 'Move to', 'Exams')
  await expect(page.getByText('Moved to Exams')).toBeVisible()
  await page.getByRole('tab', { name: /Exams/ }).click()
  await expect(saved.getByRole('link', { name: first })).toBeVisible()
  await expect(saved.getByRole('link', { name: second })).toBeHidden()

  await choose(page, 'Options for Exams', 'Rename')
  await page.getByLabel('Folder name').fill('Finals')
  await page.getByRole('dialog').getByRole('button', { name: 'Save' }).click()
  await expect(page.getByRole('tab', { name: /Finals/ })).toBeVisible()

  await choose(page, 'Options for Finals', 'Delete')
  await page.getByRole('button', { name: 'Delete folder, keep posts in Saved' }).click()
  await expect(page.getByRole('tab', { name: /Finals/ })).toBeHidden()
  await expect(saved.getByRole('link', { name: first })).toBeVisible()
  await expect(saved.getByRole('link', { name: second })).toBeVisible()

  await page.getByRole('searchbox', { name: 'Search your bookmarks' }).fill(second)
  await expect(saved.getByRole('link', { name: first })).toBeHidden()
  await expect(saved.getByRole('link', { name: second })).toBeVisible()
  await page.getByRole('searchbox', { name: 'Search your bookmarks' }).fill('')

  await page.getByRole('button', { name: 'Select', exact: true }).click()
  await page.getByRole('checkbox', { name: `Select ${first}` }).check()
  await page.getByRole('checkbox', { name: `Select ${second}` }).check()
  await page.getByRole('region', { name: 'Selected bookmarks' }).getByRole('button', { name: 'Remove' }).click()
  await expect(page.getByText('Nothing saved yet')).toBeVisible()
})

test('my posts, ask Learnora, and refine a saved post', async ({ student }) => {
  const author = await student('Refine Author')
  const title = `Rough ${stamp()}`
  const id = await makePost(author, title)
  const { page } = author

  await page.goto('/posts/mine')
  await expect(page.getByRole('list', { name: 'Your posts' }).getByRole('link', { name: title })).toBeVisible()

  await page.goto(`/posts/${id}`)
  await choose(page, 'Post options', 'Ask Learnora')
  await page.getByLabel('Your question (optional)').fill('What is this about?')
  await page.getByRole('button', { name: 'Ask', exact: true }).click()
  await expect(page.getByRole('region', { name: /Learnora.s answer/ })).toContainText(/\w/)
  await page.getByRole('button', { name: 'Close' }).first().click()

  await choose(page, 'Post options', 'Refine with AI')
  await page.getByRole('button', { name: 'Refine' }).click()
  await page.getByRole('button', { name: 'Apply to my post' }).click()
  await expect(page.getByRole('heading', { name: 'A clearer title' })).toBeVisible()
  await page.reload()
  await expect(page.getByRole('heading', { name: 'A clearer title' })).toBeVisible()
  await expect(page.getByText('A clearer body.')).toBeVisible()
})

test('a post with a study thread leads classmates into it', async ({ student }) => {
  const author = await student('Thread Starter')
  const reader = await student('Thread Seeker')
  const title = `Group up ${stamp()}`
  await author.page.goto('/posts/new')
  await author.page.getByLabel('Title').fill(title)
  await author.page.getByLabel('Details').fill('Anyone want to revise together?')
  await author.page.getByRole('checkbox', { name: 'Open a discussion thread' }).check()
  await author.page.getByRole('button', { name: 'Post', exact: true }).click()
  await expect(author.page.getByRole('link', { name: 'Open study thread' })).toBeVisible()
  const url = new URL(author.page.url()).pathname

  await reader.page.goto(url)
  await reader.page.getByRole('link', { name: 'View study thread' }).click()
  await reader.page.getByRole('button', { name: 'Request to join' }).click()
  await reader.page.getByRole('button', { name: 'Send request' }).click()
  await expect(reader.page.getByRole('button', { name: 'Requested' })).toBeVisible()
})
