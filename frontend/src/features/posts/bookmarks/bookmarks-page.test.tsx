import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse } from 'msw'
import { renderWithProviders } from '@/test/render'
import { API, server } from '@/test/server'
import { BookmarksPage } from './bookmarks-page'

const folders = [
  { id: 1, name: 'Saved', description: null, icon: '📁', color: '#6B7280', is_default: true, position: 0, count: 2 },
  { id: 2, name: 'Exam prep', description: null, icon: '📚', color: '#6B7280', is_default: false, position: 1, count: 1 },
]

const item = (bookmarkId: number, postId: number, folder = folders[0]!) => ({
  bookmark_id: bookmarkId,
  folder_id: folder.id,
  folder: folder.name,
  notes: null,
  bookmarked_at: '2026-12-01T10:00:00',
  post: {
    id: postId,
    title: `Saved post ${postId}`,
    post_type: 'question',
    tags: [],
    reactions_count: 0,
    comments_count: 0,
    bookmark_count: 1,
    posted_at: '2026-12-01T09:00:00',
    author: { id: 7, username: 'bob', name: 'Bob', avatar: null },
    user_interactions: { user_reacted: false, reaction_type: null, user_followed: false, requested_thread: null, is_thread_member: false, bookmarked: true, bookmark_folder_id: folder.id },
  },
})

const listUrl = `${API}/student/posts/bookmarked`
const page = (items: unknown[], extra: Record<string, unknown> = {}) => HttpResponse.json({ status: 'success', data: { bookmarks: items, has_more: false, next_cursor: null, total: items.length, folders, ...extra } })

describe('BookmarksPage', () => {
  it('lists saved posts with the folders and total from the first page', async () => {
    server.use(http.get(listUrl, () => page([item(1, 11), item(2, 12)])))
    renderWithProviders(<BookmarksPage />, { route: '/bookmarks' })
    expect(await screen.findByRole('link', { name: 'Saved post 11' })).toBeInTheDocument()
    expect(screen.getByText('2 saved posts')).toBeInTheDocument()
    expect(screen.getByRole('tab', { name: /Exam prep/ })).toBeInTheDocument()
  })

  describe('notes', () => {
    it('shows a note, edits it, and sends the bookmark id with the new text', async () => {
      let notes: string | null = 'old reminder'
      let patched: { url: string; body: unknown } | undefined
      server.use(
        http.get(listUrl, () => page([{ ...item(5, 11), notes }])),
        http.patch(`${API}/student/posts/bookmarks/5`, async ({ request }) => {
          const body = (await request.json()) as { notes: string }
          patched = { url: new URL(request.url).pathname, body }
          notes = body.notes || null
          return HttpResponse.json({ status: 'success', data: { bookmark_id: 5, notes } })
        }),
      )
      const user = userEvent.setup()
      renderWithProviders(<BookmarksPage />, { route: '/bookmarks' })
      expect(await screen.findByLabelText('Your note')).toHaveTextContent('old reminder')
      await user.click(screen.getByRole('button', { name: 'Edit note for Saved post 11' }))
      const box = await screen.findByRole('textbox', { name: 'Note' })
      expect(box).toHaveValue('old reminder')
      await user.clear(box)
      await user.type(box, '  revise chapter 3  ')
      await user.click(screen.getByRole('button', { name: 'Save note' }))
      await waitFor(() => expect(patched?.body).toEqual({ notes: 'revise chapter 3' }))
      expect(patched?.url).toMatch(/\/bookmarks\/5$/)
      expect(await screen.findByLabelText('Your note')).toHaveTextContent('revise chapter 3')
    })

    it('adds a first note, and clears one by saving it empty', async () => {
      let notes: string | null = null
      const bodies: unknown[] = []
      server.use(
        http.get(listUrl, () => page([{ ...item(5, 11), notes }])),
        http.patch(`${API}/student/posts/bookmarks/5`, async ({ request }) => {
          const body = (await request.json()) as { notes: string }
          bodies.push(body)
          notes = body.notes || null
          return HttpResponse.json({ status: 'success', data: { bookmark_id: 5, notes } })
        }),
      )
      const user = userEvent.setup()
      renderWithProviders(<BookmarksPage />, { route: '/bookmarks' })
      expect(screen.queryByLabelText('Your note')).not.toBeInTheDocument()
      await user.click(await screen.findByRole('button', { name: 'Add note for Saved post 11' }))
      await user.type(await screen.findByRole('textbox', { name: 'Note' }), 'ask the tutor')
      await user.click(screen.getByRole('button', { name: 'Save note' }))
      expect(await screen.findByLabelText('Your note')).toHaveTextContent('ask the tutor')

      await user.click(screen.getByRole('button', { name: 'Edit note for Saved post 11' }))
      await user.clear(await screen.findByRole('textbox', { name: 'Note' }))
      await user.click(screen.getByRole('button', { name: 'Save note' }))
      await waitFor(() => expect(screen.queryByLabelText('Your note')).not.toBeInTheDocument())
      expect(bodies).toEqual([{ notes: 'ask the tutor' }, { notes: '' }])
    })

    it('keeps the dialog open with the server’s message when saving fails', async () => {
      server.use(
        http.get(listUrl, () => page([item(5, 11)])),
        http.patch(`${API}/student/posts/bookmarks/5`, () => HttpResponse.json({ status: 'error', message: 'notes must be at most 1000 characters' }, { status: 400 })),
      )
      const user = userEvent.setup()
      renderWithProviders(<BookmarksPage />, { route: '/bookmarks' })
      await user.click(await screen.findByRole('button', { name: 'Add note for Saved post 11' }))
      await user.type(await screen.findByRole('textbox', { name: 'Note' }), 'x')
      await user.click(screen.getByRole('button', { name: 'Save note' }))
      expect(await screen.findByText('notes must be at most 1000 characters')).toBeInTheDocument()
      expect(screen.getByRole('textbox', { name: 'Note' })).toHaveValue('x')
    })
  })

  it('filters by folder, type and search using the server’s parameters', async () => {
    const seen: URLSearchParams[] = []
    server.use(
      http.get(listUrl, ({ request }) => {
        seen.push(new URL(request.url).searchParams)
        return page([item(1, 11)])
      }),
    )
    const user = userEvent.setup()
    renderWithProviders(<BookmarksPage />, { route: '/bookmarks' })
    await screen.findByRole('link', { name: 'Saved post 11' })
    await user.click(screen.getByRole('tab', { name: /Exam prep/ }))
    await user.type(screen.getByRole('searchbox', { name: 'Search your bookmarks' }), 'graphs')
    await waitFor(() => {
      const last = seen.at(-1)!
      expect(last.get('folder_id')).toBe('2')
      expect(last.get('q')).toBe('graphs')
      expect(last.get('sort')).toBe('recent')
    })
  })

  it('shows different empty messages for nothing saved and nothing matching', async () => {
    server.use(http.get(listUrl, () => page([], { folders: [] })))
    const first = renderWithProviders(<BookmarksPage />, { route: '/bookmarks' })
    expect(await screen.findByText('Nothing saved yet')).toBeInTheDocument()
    first.unmount()

    server.use(http.get(listUrl, () => page([])))
    renderWithProviders(<BookmarksPage />, { route: '/bookmarks?type=question' })
    expect(await screen.findByText('No bookmarks match')).toBeInTheDocument()
  })

  it('creates a folder and shows a duplicate-name error from the server', async () => {
    let attempts = 0
    server.use(
      http.get(listUrl, () => page([item(1, 11)])),
      http.post(`${API}/student/posts/bookmarks/folders`, async ({ request }) => {
        attempts += 1
        const { name } = (await request.json()) as { name: string }
        if (name === 'Saved') return HttpResponse.json({ status: 'error', message: 'That folder already exists' }, { status: 409 })
        return HttpResponse.json({ status: 'success', data: { folder: { ...folders[1], id: 3, name } } }, { status: 201 })
      }),
    )
    const user = userEvent.setup()
    renderWithProviders(<BookmarksPage />, { route: '/bookmarks' })
    await user.click(await screen.findByRole('button', { name: 'New folder' }))
    await user.type(screen.getByLabelText('Folder name'), 'Saved')
    await user.click(screen.getByRole('button', { name: 'Create' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('That folder already exists')
    await user.clear(screen.getByLabelText('Folder name'))
    await user.type(screen.getByLabelText('Folder name'), 'Projects')
    await user.click(screen.getByRole('button', { name: 'Create' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(attempts).toBe(2)
  })

  it('deletes a folder with the chosen mode', async () => {
    let mode: string | null = null
    server.use(
      http.get(listUrl, () => page([item(3, 13, folders[1])])),
      http.delete(`${API}/student/posts/bookmarks/folders/2`, ({ request }) => {
        mode = new URL(request.url).searchParams.get('mode')
        return HttpResponse.json({ status: 'success', data: {} })
      }),
    )
    const user = userEvent.setup()
    renderWithProviders(<BookmarksPage />, { route: '/bookmarks?folder=2' })
    await user.click(await screen.findByRole('button', { name: 'Options for Exam prep' }))
    await user.click(await screen.findByRole('menuitem', { name: 'Delete' }))
    await user.click(await screen.findByRole('button', { name: 'Delete folder, keep posts in Saved' }))
    await waitFor(() => expect(mode).toBe('move'))
  })

  it('does not offer rename or delete for the default folder', async () => {
    server.use(http.get(listUrl, () => page([item(1, 11)])))
    renderWithProviders(<BookmarksPage />, { route: '/bookmarks?folder=1' })
    await screen.findByRole('link', { name: 'Saved post 11' })
    expect(screen.queryByRole('button', { name: /^Options for/ })).not.toBeInTheDocument()
  })

  it('moves and removes the selected posts', async () => {
    let moved: unknown
    let removed: unknown
    let gone = false
    server.use(
      http.get(listUrl, () => page(gone ? [item(2, 12)] : [item(1, 11), item(2, 12)])),
      http.post(`${API}/student/posts/bookmarks/move`, async ({ request }) => ((moved = await request.json()), HttpResponse.json({ status: 'success', data: {} }))),
      http.post(`${API}/student/posts/bookmarks/bulk-remove`, async ({ request }) => ((removed = await request.json()), (gone = true), HttpResponse.json({ status: 'success', data: { removed: 1 } }))),
    )
    const user = userEvent.setup()
    renderWithProviders(<BookmarksPage />, { route: '/bookmarks' })
    await screen.findByRole('link', { name: 'Saved post 11' })
    await user.click(screen.getByRole('button', { name: 'Select' }))
    const bar = screen.getByRole('region', { name: 'Selected bookmarks' })
    expect(within(bar).getByRole('button', { name: 'Remove' })).toBeDisabled()

    await user.click(screen.getByRole('checkbox', { name: 'Select Saved post 11' }))
    await user.click(within(bar).getByRole('button', { name: 'Move to' }))
    await user.click(await screen.findByRole('menuitem', { name: /Exam prep/ }))
    await waitFor(() => expect(moved).toEqual({ post_ids: [11], folder_id: 2 }))

    await user.click(screen.getByRole('button', { name: 'Select' }))
    await user.click(screen.getByRole('checkbox', { name: 'Select Saved post 11' }))
    await user.click(within(screen.getByRole('region', { name: 'Selected bookmarks' })).getByRole('button', { name: 'Remove' }))
    await waitFor(() => expect(removed).toEqual({ post_ids: [11] }))
    await waitFor(() => expect(screen.queryByRole('link', { name: 'Saved post 11' })).not.toBeInTheDocument())
  })

  it('drops a post from the list when you un-bookmark it from its card', async () => {
    let calls = 0
    server.use(
      http.get(listUrl, () => ((calls += 1), page(calls === 1 ? [item(1, 11)] : []))),
      http.delete(`${API}/student/posts/11/bookmark`, () => HttpResponse.json({ status: 'success', data: { post_id: 11, bookmarked: false, bookmark_count: 0 } })),
    )
    const user = userEvent.setup()
    renderWithProviders(<BookmarksPage />, { route: '/bookmarks' })
    await user.click(await screen.findByRole('button', { name: 'Remove bookmark' }))
    await waitFor(() => expect(screen.queryByRole('link', { name: 'Saved post 11' })).not.toBeInTheDocument())
  })
})
