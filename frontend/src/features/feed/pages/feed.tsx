import { Newspaper, PenSquare } from 'lucide-react'
import { Link, useSearchParams } from 'react-router'
import { paths } from '@/app/paths'
import { ErrorState } from '@/components/ui/error-state'
import { LoadMore } from '@/components/ui/pagination'
import { EmptyState } from '@/components/ui/empty-state'
import { PageHeader } from '@/components/ui/page-header'
import { Select } from '@/components/ui/select'
import { Skeleton } from '@/components/ui/skeleton'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { Button } from '@/components/ui/button'
import { useAuth } from '@/core/auth/use-auth'
import { PostCard } from '@/features/posts/public'
import { FEED_FILTERS, FEED_POST_TYPES, type FeedFilter } from '../api'
import { useFeed } from '../hooks/use-feed'

const FILTER_LABEL: Record<FeedFilter, string> = {
  all: 'For you',
  connections: 'Connections',
  department: 'My department',
  trending: 'Trending',
  unsolved: 'Unsolved',
}

const EMPTY_COPY: Record<FeedFilter, string> = {
  all: 'No posts yet. Be the first to ask a question or share something you’ve learned.',
  connections: 'Nothing from your connections yet. Connect with classmates to see what they post.',
  department: 'Nobody in your department has posted yet.',
  trending: 'Nothing is trending right now.',
  unsolved: 'Every question has an answer. Nice.',
}

const ALL_TYPES = 'all'

function parseFilter(value: string | null): FeedFilter {
  return (FEED_FILTERS as readonly string[]).includes(value ?? '') ? (value as FeedFilter) : 'all'
}

export function FeedPage() {
  const { user } = useAuth()
  const [params, setParams] = useSearchParams()
  const filter = parseFilter(params.get('filter'))
  const rawType = params.get('type')
  const postType = rawType && (FEED_POST_TYPES as readonly string[]).includes(rawType) ? rawType : undefined

  const feed = useFeed({ filter, postType })
  // A failed refetch or next page keeps the posts already loaded, so only a failure with nothing to show replaces the list.
  const failedWithoutData = feed.isError && !feed.data
  const inlineError: unknown = feed.isError && feed.data ? feed.error : null

  function update(next: { filter?: FeedFilter; type?: string | undefined }) {
    const copy = new URLSearchParams(params)
    const f = next.filter ?? filter
    const t = 'type' in next ? next.type : postType
    if (f === 'all') copy.delete('filter')
    else copy.set('filter', f)
    if (t) copy.set('type', t)
    else copy.delete('type')
    setParams(copy, { replace: true })
  }

  return (
    <>
      <PageHeader
        title={user ? `Welcome back, ${user.name.split(' ')[0]}` : 'Your feed'}
        description="What your classmates are asking and sharing."
        actions={
          <Button asChild>
            <Link to={paths.newPost}>
              <PenSquare aria-hidden="true" /> New post
            </Link>
          </Button>
        }
      />

      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <Tabs value={filter} onValueChange={(v) => update({ filter: parseFilter(v) })} className="min-w-0">
          <TabsList aria-label="Feed filter">
            {FEED_FILTERS.map((f) => (
              <TabsTrigger key={f} value={f}>
                {FILTER_LABEL[f]}
              </TabsTrigger>
            ))}
          </TabsList>
        </Tabs>
        <Select
          aria-label="Post type"
          className="w-44"
          value={postType ?? ALL_TYPES}
          onValueChange={(v) => update({ type: v === ALL_TYPES ? undefined : v })}
          options={[{ value: ALL_TYPES, label: 'All post types' }, ...FEED_POST_TYPES.map((t) => ({ value: t, label: t.charAt(0).toUpperCase() + t.slice(1) }))]}
        />
      </div>

      {feed.isPending ? (
        <div className="grid gap-3" role="status" aria-label="Loading posts">
          <Skeleton className="h-40 w-full" />
          <Skeleton className="h-40 w-full" />
          <Skeleton className="h-40 w-full" />
        </div>
      ) : failedWithoutData ? (
        <ErrorState error={feed.error} onRetry={() => void feed.refetch()} />
      ) : feed.posts.length === 0 ? (
        <EmptyState
          icon={Newspaper}
          title={postType ? 'No posts of this type' : 'Nothing here yet'}
          description={postType ? 'Try another type, or clear the filter.' : EMPTY_COPY[filter]}
          action={
            postType ? (
              <Button variant="secondary" onClick={() => update({ type: undefined })}>
                Clear filter
              </Button>
            ) : (
              <Button asChild>
                <Link to={paths.newPost}>Write a post</Link>
              </Button>
            )
          }
        />
      ) : (
        <>
          <ul className="grid gap-3" aria-label="Posts">
            {feed.posts.map((post) => (
              <li key={post.id}>
                <PostCard post={post} />
              </li>
            ))}
          </ul>
          {inlineError ? <ErrorState compact error={inlineError} onRetry={() => void feed.fetchNextPage()} /> : null}
          <LoadMore hasMore={feed.hasNextPage} loading={feed.isFetchingNextPage} onLoadMore={() => void feed.fetchNextPage()} />
        </>
      )}
    </>
  )
}
