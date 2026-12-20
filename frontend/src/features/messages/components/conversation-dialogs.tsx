import { useInfiniteQuery, useQuery } from '@tanstack/react-query'
import { File as FileIcon, Link2, Search } from 'lucide-react'
import { useState } from 'react'
import { QueryBoundary } from '@/components/feedback/query-boundary'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent } from '@/components/ui/dialog'
import { EmptyState } from '@/components/ui/empty-state'
import { Input } from '@/components/ui/input'
import { formatBytes, formatRelativeTime } from '@/lib/format'
import { getSharedMedia, searchKey, searchMessages, sharedMediaKey } from '../api'
import type { SharedMediaItem, SharedMediaType } from '../types'

interface Props {
  open: boolean
  onOpenChange: (open: boolean) => void
  partnerId: number
  partnerName: string
}

const SEARCH_MAX = 100 // the server rejects longer queries

/** Search the messages in one conversation. */
export function ConversationSearchDialog({ open, onOpenChange, partnerId, partnerName }: Props) {
  const [draft, setDraft] = useState('')
  const [term, setTerm] = useState('')
  const query = useQuery({ queryKey: searchKey(partnerId, term), queryFn: ({ signal }) => searchMessages(partnerId, term, signal), enabled: open && term.length > 0 })
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent title={`Search with ${partnerName}`} className="max-w-lg">
        <form onSubmit={(e) => { e.preventDefault(); setTerm(draft.trim()) }} role="search" className="flex gap-2">
          <Input aria-label="Search messages" maxLength={SEARCH_MAX} value={draft} onChange={(e) => setDraft(e.target.value)} />
          <Button type="submit" disabled={draft.trim().length === 0}><Search aria-hidden="true" />Search</Button>
        </form>
        <div className="mt-4" aria-live="polite">
          {term ? (
            <QueryBoundary query={query} isEmpty={(r) => r.length === 0} empty={<EmptyState title="No matches" description={`Nothing in this conversation mentions "${term}".`} />}>
              {(rows) => (
                <ul className="grid gap-3">
                  {rows.map((r) => (
                    <li key={r.message_id} className="rounded-md border border-line p-3">
                      <p className="text-sm font-semibold">{r.from_me ? 'You' : r.partner.name} <span className="font-normal text-muted">· {formatRelativeTime(r.sent_at)}</span></p>
                      <p className="break-words whitespace-pre-wrap">{r.body}</p>
                    </li>
                  ))}
                </ul>
              )}
            </QueryBoundary>
          ) : null}
        </div>
      </DialogContent>
    </Dialog>
  )
}

const TABS: { value: SharedMediaType; label: string }[] = [
  { value: 'all', label: 'All' },
  { value: 'images', label: 'Images' },
  { value: 'videos', label: 'Videos' },
  { value: 'documents', label: 'Files' },
  { value: 'links', label: 'Links' },
]

function MediaTile({ item }: { item: SharedMediaItem }) {
  const name = item.name ?? 'Attachment'
  if (item.type === 'images') {
    return <a href={item.url} target="_blank" rel="noopener noreferrer" className="block aspect-square overflow-hidden rounded-md bg-sunken"><img src={item.url} alt={name} loading="lazy" className="size-full object-cover" /></a>
  }
  return (
    <a href={item.url} target="_blank" rel="noopener noreferrer" className="flex items-center gap-2 rounded-md border border-line p-2 hover:bg-sunken">
      {item.type === 'links' ? <Link2 className="size-5 shrink-0 text-muted" aria-hidden="true" /> : <FileIcon className="size-5 shrink-0 text-muted" aria-hidden="true" />}
      <span className="min-w-0 flex-1 truncate text-sm">{name}</span>
      {item.size ? <span className="shrink-0 text-xs text-muted">{formatBytes(item.size)}</span> : null}
    </a>
  )
}

/** Images, videos, files and links shared in one conversation. */
export function SharedMediaDialog({ open, onOpenChange, partnerId, partnerName }: Props) {
  const [type, setType] = useState<SharedMediaType>('all')
  const query = useInfiniteQuery({
    queryKey: sharedMediaKey(partnerId, type),
    queryFn: ({ pageParam, signal }) => getSharedMedia(partnerId, type, pageParam, signal),
    initialPageParam: 1,
    getNextPageParam: (last) => (last.pagination.has_next ? last.pagination.page + 1 : undefined),
    enabled: open,
    select: (data) => ({ items: data.pages.flatMap((p) => p.media), counts: data.pages[0]?.counts }),
  })
  const counts = query.data?.counts

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent title={`Shared with ${partnerName}`} className="max-w-xl">
        <div role="group" aria-label="Filter by kind" className="mb-3 flex flex-wrap gap-2">
          {TABS.map((t) => (
            <Button key={t.value} size="sm" variant={type === t.value ? 'primary' : 'secondary'} aria-pressed={type === t.value} onClick={() => setType(t.value)}>
              {t.label}{counts ? ` (${t.value === 'all' ? counts.total : counts[t.value]})` : ''}
            </Button>
          ))}
        </div>
        <QueryBoundary
          query={query}
          isEmpty={(d) => d.items.length === 0}
          empty={<EmptyState title="Nothing shared yet" description="Photos, files and links you send each other appear here." />}
        >
          {({ items: rows }) => (
            <>
              <ul className="grid grid-cols-2 gap-2 sm:grid-cols-3">{rows.map((m, i) => <li key={`${m.message_id}-${i}`}><MediaTile item={m} /></li>)}</ul>
              {query.hasNextPage ? <div className="mt-3 flex justify-center"><Button variant="secondary" loading={query.isFetchingNextPage} onClick={() => void query.fetchNextPage()}>Load more</Button></div> : null}
            </>
          )}
        </QueryBoundary>
      </DialogContent>
    </Dialog>
  )
}
