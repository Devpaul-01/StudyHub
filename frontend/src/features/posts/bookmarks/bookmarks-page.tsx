import { Bookmark, FolderInput, FolderPlus, MoreHorizontal, NotebookPen, Pencil, Trash2 } from 'lucide-react'
import { useState } from 'react'
import { useSearchParams } from 'react-router'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { EmptyState } from '@/components/ui/empty-state'
import { ErrorState } from '@/components/ui/error-state'
import { Input } from '@/components/ui/input'
import { LoadMore } from '@/components/ui/pagination'
import { PageHeader } from '@/components/ui/page-header'
import { Select } from '@/components/ui/select'
import { Skeleton } from '@/components/ui/skeleton'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { toast } from '@/components/ui/toaster'
import { errorMessage } from '@/core/api/errors'
import { useDebouncedValue } from '@/lib/use-debounced-value'
import { PostCard } from '../components/post-card'
import { POST_TYPES } from '../schemas'
import type { BookmarkFilters, BookmarkFolder } from './api'
import { DeleteFolderDialog, FolderNameDialog } from './folder-dialogs'
import { NoteDialog } from './note-dialog'
import { useBookmarks, useFolderActions, useMoveBookmarks, useRemoveBookmarks, useSaveNote } from './hooks'
import type { BookmarkItem } from './api'

const ALL = 'all'

export function BookmarksPage() {
  const [params, setParams] = useSearchParams()
  const folderParam = params.get('folder')
  const folderId = folderParam && /^\d+$/.test(folderParam) ? Number(folderParam) : undefined
  const type = POST_TYPES.some((t) => t.value === params.get('type')) ? (params.get('type') ?? undefined) : undefined
  const sort: BookmarkFilters['sort'] = params.get('sort') === 'oldest' ? 'oldest' : 'recent'
  const [search, setSearch] = useState(params.get('q') ?? '')
  const q = useDebouncedValue(search.trim(), 350)

  const list = useBookmarks({ folderId, type, q: q || undefined, sort })
  const actions = useFolderActions()
  const move = useMoveBookmarks()
  const remove = useRemoveBookmarks()

  const [selecting, setSelecting] = useState(false)
  const [selected, setSelected] = useState<number[]>([])
  const [creating, setCreating] = useState(false)
  const [renaming, setRenaming] = useState<BookmarkFolder | null>(null)
  const [deleting, setDeleting] = useState<BookmarkFolder | null>(null)

  const currentFolder = list.folders.find((f) => f.id === folderId)
  const failed = (e: unknown) => toast.error(errorMessage(e))

  function setParam(key: string, value: string | undefined) {
    const copy = new URLSearchParams(params)
    if (value) copy.set(key, value)
    else copy.delete(key)
    setParams(copy, { replace: true })
  }

  const leaveSelecting = () => {
    setSelecting(false)
    setSelected([])
  }
  const toggle = (id: number, on: boolean) => setSelected((s) => (on ? [...s, id] : s.filter((x) => x !== id)))

  return (
    <>
      <PageHeader
        title="Bookmarks"
        description={list.isSuccess ? `${list.total} saved post${list.total === 1 ? '' : 's'}` : 'Posts you’ve saved.'}
        actions={
          <>
            <Button variant="secondary" onClick={() => setCreating(true)}>
              <FolderPlus aria-hidden="true" /> New folder
            </Button>
            <Button variant={selecting ? 'primary' : 'secondary'} aria-pressed={selecting} onClick={() => (selecting ? leaveSelecting() : setSelecting(true))}>
              {selecting ? 'Done' : 'Select'}
            </Button>
          </>
        }
      />

      {list.folders.length > 0 ? (
        <div className="mb-3 flex items-center gap-1">
          <Tabs value={folderId ? String(folderId) : ALL} onValueChange={(v) => setParam('folder', v === ALL ? undefined : v)} className="min-w-0 flex-1">
            <TabsList aria-label="Folders">
              <TabsTrigger value={ALL}>All</TabsTrigger>
              {list.folders.map((f) => (
                <TabsTrigger key={f.id} value={String(f.id)}>
                  <span aria-hidden="true">{f.icon}</span> {f.name} <span className="font-normal text-muted">{f.count}</span>
                </TabsTrigger>
              ))}
            </TabsList>
          </Tabs>
          {currentFolder && !currentFolder.is_default ? (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="ghost" size="sm" className="px-2" aria-label={`Options for ${currentFolder.name}`}>
                  <MoreHorizontal aria-hidden="true" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuItem onSelect={() => setRenaming(currentFolder)}>
                  <Pencil aria-hidden="true" /> Rename
                </DropdownMenuItem>
                <DropdownMenuItem tone="danger" onSelect={() => setDeleting(currentFolder)}>
                  <Trash2 aria-hidden="true" /> Delete
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          ) : null}
        </div>
      ) : null}

      <div className="mb-4 grid gap-2 sm:grid-cols-[1fr_11rem_10rem]">
        <Input type="search" aria-label="Search your bookmarks" placeholder="Search your bookmarks" value={search} onChange={(e) => setSearch(e.target.value)} />
        <Select aria-label="Post type" value={type ?? ALL} onValueChange={(v) => setParam('type', v === ALL ? undefined : v)} options={[{ value: ALL, label: 'All types' }, ...POST_TYPES.map((t) => ({ value: t.value, label: t.label }))]} />
        <Select aria-label="Sort" value={sort} onValueChange={(v) => setParam('sort', v === 'recent' ? undefined : v)} options={[{ value: 'recent', label: 'Newest saved' }, { value: 'oldest', label: 'Oldest saved' }]} />
      </div>

      {list.isPending ? (
        <div className="grid gap-3" role="status" aria-label="Loading bookmarks">
          <Skeleton className="h-36 w-full" />
          <Skeleton className="h-36 w-full" />
        </div>
      ) : list.isError && !list.data ? (
        <ErrorState error={list.error} onRetry={() => void list.refetch()} />
      ) : list.items.length === 0 ? (
        q || type || folderId ? (
          <EmptyState icon={Bookmark} title="No bookmarks match" description="Try a different folder or search." />
        ) : (
          <EmptyState icon={Bookmark} title="Nothing saved yet" description="Tap the bookmark on any post to keep it here for later." />
        )
      ) : (
        <>
          <ul className="grid gap-3 pb-20" aria-label="Bookmarked posts">
            {list.items.map((item) => (
              <li key={item.bookmark_id} className="flex items-start gap-2">
                {selecting ? <Checkbox className="mt-5" aria-label={`Select ${item.post.title}`} checked={selected.includes(item.post.id)} onCheckedChange={(c) => toggle(item.post.id, c === true)} /> : null}
                <div className="min-w-0 flex-1">
                  <PostCard post={item.post} />
                  {item.folder && !currentFolder ? <p className="mt-1 px-1 text-xs text-muted">In {item.folder}</p> : null}
                  <BookmarkNote item={item} />
                </div>
              </li>
            ))}
          </ul>
          <LoadMore hasMore={list.hasNextPage} loading={list.isFetchingNextPage} onLoadMore={() => void list.fetchNextPage()} />
        </>
      )}

      {selecting ? (
        <div className="fixed inset-x-0 bottom-16 z-20 border-t border-line bg-surface p-3 shadow-lg md:bottom-0 md:left-auto" role="region" aria-label="Selected bookmarks">
          <div className="mx-auto flex max-w-3xl items-center gap-2">
            <span className="mr-auto text-sm font-semibold">{selected.length} selected</span>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="secondary" disabled={selected.length === 0}>
                  <FolderInput aria-hidden="true" /> Move to
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuLabel>Move to folder</DropdownMenuLabel>
                {list.folders.map((f) => (
                  <DropdownMenuItem
                    key={f.id}
                    onSelect={() =>
                      move.mutate(
                        { postIds: selected, folderId: f.id },
                        {
                          onSuccess: () => {
                            toast.success(`Moved to ${f.name}`)
                            leaveSelecting()
                          },
                          onError: failed,
                        },
                      )
                    }
                  >
                    <span aria-hidden="true">{f.icon}</span> {f.name}
                  </DropdownMenuItem>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>
            <Button
              variant="danger"
              disabled={selected.length === 0}
              loading={remove.isPending}
              onClick={() =>
                remove.mutate(selected, {
                  onSuccess: () => {
                    toast.success('Removed from bookmarks')
                    leaveSelecting()
                  },
                  onError: failed,
                })
              }
            >
              <Trash2 aria-hidden="true" /> Remove
            </Button>
          </div>
        </div>
      ) : null}

      {/* Keyed so each open starts from the right name. */}
      <FolderNameDialog key={creating ? 'new-open' : 'new'} open={creating} onOpenChange={setCreating} title="New folder" submitLabel="Create" onSubmit={(name) => actions.create.mutateAsync(name)} />
      {renaming ? (
        <FolderNameDialog key={renaming.id} open onOpenChange={(o) => !o && setRenaming(null)} title="Rename folder" submitLabel="Save" initial={renaming.name} onSubmit={(name) => actions.rename.mutateAsync({ id: renaming.id, name })} />
      ) : null}
      <DeleteFolderDialog
        folder={deleting}
        onOpenChange={(o) => !o && setDeleting(null)}
        onDelete={async (mode) => {
          if (!deleting) return
          await actions.remove.mutateAsync({ id: deleting.id, mode })
          if (folderId === deleting.id) setParam('folder', undefined)
        }}
      />
    </>
  )
}

/** A bookmark's private note, with a button to add or change it. */
function BookmarkNote({ item }: { item: BookmarkItem }) {
  const [editing, setEditing] = useState(false)
  const save = useSaveNote()
  const note = item.notes ?? ''
  return (
    <div className="mt-1 flex items-start gap-2 px-1 text-sm">
      {note ? (
        <p className="min-w-0 flex-1 break-words whitespace-pre-wrap text-muted" aria-label="Your note">
          {note}
        </p>
      ) : (
        <span className="flex-1" />
      )}
      <Button variant="ghost" size="sm" className="shrink-0 px-2" onClick={() => setEditing(true)} aria-label={`${note ? 'Edit note' : 'Add note'} for ${item.post.title}`}>
        <NotebookPen aria-hidden="true" /> {note ? 'Edit note' : 'Add note'}
      </Button>
      {editing ? <NoteDialog open onOpenChange={setEditing} postTitle={item.post.title} initial={note} onSave={(notes) => save.mutateAsync({ bookmarkId: item.bookmark_id, notes })} /> : null}
    </div>
  )
}
