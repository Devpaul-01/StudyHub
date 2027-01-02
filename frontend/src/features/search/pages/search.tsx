import { SearchX } from 'lucide-react'
import { useState, type FormEvent } from 'react'
import { useSearchParams } from 'react-router'
import { QueryBoundary } from '@/components/feedback/query-boundary'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { EmptyState } from '@/components/ui/empty-state'
import { Label } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { PageHeader } from '@/components/ui/page-header'
import { Pagination } from '@/components/ui/pagination'
import { Select } from '@/components/ui/select'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { useDebouncedValue } from '@/lib/use-debounced-value'
import { PostCard } from '@/features/posts/public'
import type { SearchFilters, SearchTab } from '../api'
import { ClearButton, SearchHome } from '../components/discovery'
import { PersonResultCard, ThreadResultCard } from '../components/result-cards'
import { Suggestions } from '../components/suggestions'
import { MIN_QUERY, useFilterOptions, useSearchAll, useSearchHistory, useSearchPosts, useSearchThreads, useSearchUsers } from '../hooks'

const TABS: { value: SearchTab; label: string }[] = [
  { value: 'all', label: 'Top' },
  { value: 'posts', label: 'Posts' },
  { value: 'users', label: 'People' },
  { value: 'threads', label: 'Threads' },
]
const POST_TYPES = ['question', 'discussion', 'announcement', 'resource', 'problem']
const ANY = 'any'

const parseTab = (v: string | null): SearchTab => (TABS.some((t) => t.value === v) ? (v as SearchTab) : 'all')

export function SearchPage() {
  const [params, setParams] = useSearchParams()
  const q = (params.get('q') ?? '').trim()
  const tab = parseTab(params.get('tab'))
  const page = Math.max(1, Number.parseInt(params.get('page') ?? '1', 10) || 1)

  const [draft, setDraft] = useState(q)
  const [focused, setFocused] = useState(false)
  // Keep the box in step when the URL changes from outside (back button, a recent search).
  const [seenQ, setSeenQ] = useState(q)
  if (seenQ !== q) {
    setSeenQ(q)
    setDraft(q)
  }
  const typed = useDebouncedValue(draft.trim(), 250)
  const { save } = useSearchHistory()

  function update(next: Record<string, string | undefined>, opts: { resetPage?: boolean } = { resetPage: true }) {
    const copy = new URLSearchParams(params)
    for (const [k, v] of Object.entries(next)) {
      if (v) copy.set(k, v)
      else copy.delete(k)
    }
    if (opts.resetPage) copy.delete('page')
    setParams(copy, { replace: false })
  }

  function run(text: string) {
    const value = text.trim()
    setFocused(false)
    if (value.length < MIN_QUERY) return
    update({ q: value, tab: params.get('tab') ?? undefined })
    save.mutate(value)
  }

  function onSubmit(e: FormEvent) {
    e.preventDefault()
    run(draft)
  }

  const filters: SearchFilters = {
    q,
    page,
    postType: params.get('type') ?? undefined,
    solved: params.get('solved') === 'solved' ? 'solved' : params.get('solved') === 'unsolved' ? 'unsolved' : undefined,
    sort: params.get('sort') ?? undefined,
    department: params.get('dept') ?? undefined,
    classLevel: params.get('level') ?? undefined,
    openOnly: params.get('open') === '1',
  }

  return (
    <>
      <PageHeader title="Search" description="Find posts, people and study threads." />

      <form role="search" onSubmit={onSubmit} className="relative mb-4" onFocus={() => setFocused(true)} onBlur={(e) => !e.currentTarget.contains(e.relatedTarget) && setFocused(false)}>
        <div className="flex items-center gap-2">
          <div className="relative flex-1">
            <Input type="search" aria-label="Search" placeholder="Search StudyHub" value={draft} autoComplete="off" onChange={(e) => setDraft(e.target.value)} className="pr-10 [&::-webkit-search-cancel-button]:appearance-none" />
            {draft ? (
              <span className="absolute inset-y-0 right-1 flex items-center">
                <ClearButton
                  onClick={() => {
                    setDraft('')
                    update({ q: undefined, page: undefined })
                  }}
                />
              </span>
            ) : null}
          </div>
          <Button type="submit" disabled={draft.trim().length < MIN_QUERY}>
            Search
          </Button>
        </div>
        {focused && typed.length >= MIN_QUERY && typed !== q ? <Suggestions q={typed} onNavigate={() => setFocused(false)} /> : null}
      </form>

      {q.length < MIN_QUERY ? (
        <>
          {q.length > 0 ? <p className="mb-4 text-sm text-muted">Type at least {MIN_QUERY} characters to search.</p> : null}
          <SearchHome onPick={run} />
        </>
      ) : (
        <>
          <Tabs value={tab} onValueChange={(v) => update({ tab: v === 'all' ? undefined : v, type: undefined, solved: undefined, sort: undefined, dept: undefined, level: undefined, open: undefined })} className="mb-4">
            <TabsList aria-label="Result type">
              {TABS.map((t) => (
                <TabsTrigger key={t.value} value={t.value}>
                  {t.label}
                </TabsTrigger>
              ))}
            </TabsList>
          </Tabs>
          {tab === 'all' ? <AllResults q={q} onSeeAll={(t) => update({ tab: t })} /> : null}
          {tab === 'posts' ? <PostResults filters={filters} update={update} /> : null}
          {tab === 'users' ? <UserResults filters={filters} update={update} /> : null}
          {tab === 'threads' ? <ThreadResults filters={filters} update={update} /> : null}
        </>
      )}
    </>
  )
}

type Update = (next: Record<string, string | undefined>, opts?: { resetPage?: boolean }) => void

function NoResults({ q }: { q: string }) {
  return <EmptyState icon={SearchX} title={`No results for “${q}”`} description="Check the spelling, or try fewer or more general words." />
}

function Pager({ data, update }: { data: { page: number; pageSize: number; total: number }; update: Update }) {
  return (
    <Pagination
      page={data.page}
      pageSize={data.pageSize}
      total={data.total}
      onPageChange={(next) => {
        update({ page: next <= 1 ? undefined : String(next) }, { resetPage: false })
        window.scrollTo({ top: 0 })
      }}
    />
  )
}

function AllResults({ q, onSeeAll }: { q: string; onSeeAll: (tab: SearchTab) => void }) {
  const query = useSearchAll(q)
  return (
    <QueryBoundary query={query} isEmpty={(d) => d.counts.total === 0} empty={<NoResults q={q} />}>
      {(d) => (
        <div className="grid gap-6">
          <Group title="Posts" count={d.counts.posts} shown={d.posts.length} onSeeAll={() => onSeeAll('posts')}>
            {d.posts.map((p) => (
              <li key={p.id}>
                <PostCard post={p} />
              </li>
            ))}
          </Group>
          <Group title="People" count={d.counts.users} shown={d.users.length} onSeeAll={() => onSeeAll('users')}>
            {d.users.map((u) => (
              <li key={u.id}>
                <PersonResultCard person={u} />
              </li>
            ))}
          </Group>
          <Group title="Threads" count={d.counts.threads} shown={d.threads.length} onSeeAll={() => onSeeAll('threads')}>
            {d.threads.map((t) => (
              <li key={t.id}>
                <ThreadResultCard thread={t} />
              </li>
            ))}
          </Group>
        </div>
      )}
    </QueryBoundary>
  )
}

function Group({ title, count, shown, onSeeAll, children }: { title: string; count: number; shown: number; onSeeAll: () => void; children: React.ReactNode }) {
  if (shown === 0) return null
  return (
    <section aria-label={title} className="grid gap-2">
      <div className="flex items-center justify-between">
        <h2 className="font-bold">
          {title} <span className="font-normal text-muted">{count}</span>
        </h2>
        {count > shown ? (
          <Button variant="link" className="text-sm" onClick={onSeeAll}>
            See all {count}
          </Button>
        ) : null}
      </div>
      <ul className="grid gap-3">{children}</ul>
    </section>
  )
}

function PostResults({ filters, update }: { filters: SearchFilters; update: Update }) {
  const query = useSearchPosts(filters)
  return (
    <>
      <div className="mb-4 grid gap-2 sm:grid-cols-3">
        <Select aria-label="Post type" value={filters.postType ?? ANY} onValueChange={(v) => update({ type: v === ANY ? undefined : v })} options={[{ value: ANY, label: 'All types' }, ...POST_TYPES.map((t) => ({ value: t, label: t.charAt(0).toUpperCase() + t.slice(1) }))]} />
        <Select aria-label="Status" value={filters.solved ?? ANY} onValueChange={(v) => update({ solved: v === ANY ? undefined : v })} options={[{ value: ANY, label: 'Solved or not' }, { value: 'solved', label: 'Solved' }, { value: 'unsolved', label: 'Unsolved' }]} />
        <Select aria-label="Sort" value={filters.sort ?? 'recent'} onValueChange={(v) => update({ sort: v === 'recent' ? undefined : v })} options={[{ value: 'recent', label: 'Most recent' }, { value: 'relevance', label: 'Most relevant' }, { value: 'popular', label: 'Most popular' }, { value: 'trending', label: 'Trending' }]} />
      </div>
      <QueryBoundary query={query} isEmpty={(d) => d.items.length === 0} empty={<NoResults q={filters.q} />}>
        {(d) => (
          <>
            <ul className="grid gap-3" aria-label="Post results">
              {d.items.map((p) => (
                <li key={p.id}>
                  <PostCard post={p} />
                </li>
              ))}
            </ul>
            <Pager data={d} update={update} />
          </>
        )}
      </QueryBoundary>
    </>
  )
}

function UserResults({ filters, update }: { filters: SearchFilters; update: Update }) {
  const query = useSearchUsers(filters)
  const { departments, classLevels } = useFilterOptions()
  return (
    <>
      <div className="mb-4 grid gap-2 sm:grid-cols-3">
        <Select aria-label="Department" value={filters.department ?? ANY} onValueChange={(v) => update({ dept: v === ANY ? undefined : v })} options={[{ value: ANY, label: 'Any department' }, ...(departments.data ?? []).map((d) => ({ value: d.name, label: d.name }))]} />
        <Select aria-label="Level" value={filters.classLevel ?? ANY} onValueChange={(v) => update({ level: v === ANY ? undefined : v })} options={[{ value: ANY, label: 'Any level' }, ...(classLevels.data ?? []).map((d) => ({ value: d.name, label: d.name }))]} />
        <Select aria-label="Sort" value={filters.sort ?? 'relevance'} onValueChange={(v) => update({ sort: v === 'relevance' ? undefined : v })} options={[{ value: 'relevance', label: 'Most relevant' }, { value: 'reputation', label: 'Highest reputation' }, { value: 'name', label: 'Name' }, { value: 'recent', label: 'Recently active' }]} />
      </div>
      <QueryBoundary query={query} isEmpty={(d) => d.items.length === 0} empty={<NoResults q={filters.q} />}>
        {(d) => (
          <>
            <ul className="grid gap-3" aria-label="People results">
              {d.items.map((u) => (
                <li key={u.id}>
                  <PersonResultCard person={u} />
                </li>
              ))}
            </ul>
            <Pager data={d} update={update} />
          </>
        )}
      </QueryBoundary>
    </>
  )
}

function ThreadResults({ filters, update }: { filters: SearchFilters; update: Update }) {
  const query = useSearchThreads(filters)
  return (
    <>
      <div className="mb-4 flex items-center gap-2">
        <Checkbox id="open-only" checked={Boolean(filters.openOnly)} onCheckedChange={(c) => update({ open: c === true ? '1' : undefined })} />
        <Label htmlFor="open-only" className="font-normal">
          Only threads that are open to join
        </Label>
      </div>
      <QueryBoundary query={query} isEmpty={(d) => d.items.length === 0} empty={<NoResults q={filters.q} />}>
        {(d) => (
          <>
            <ul className="grid gap-3" aria-label="Thread results">
              {d.items.map((t) => (
                <li key={t.id}>
                  <ThreadResultCard thread={t} />
                </li>
              ))}
            </ul>
            <Pager data={d} update={update} />
          </>
        )}
      </QueryBoundary>
    </>
  )
}
