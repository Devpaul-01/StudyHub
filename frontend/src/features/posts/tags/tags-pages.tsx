import { Hash, Tags } from 'lucide-react'
import { useMemo, useState } from 'react'
import { Link, useParams, useSearchParams } from 'react-router'
import { paths } from '@/app/paths'
import { QueryBoundary } from '@/components/feedback/query-boundary'
import { EmptyState } from '@/components/ui/empty-state'
import { Input } from '@/components/ui/input'
import { PageHeader } from '@/components/ui/page-header'
import { Pagination } from '@/components/ui/pagination'
import { useQuery, keepPreviousData } from '@tanstack/react-query'
import { PostCard } from '../components/post-card'
import { postKeys } from '../keys'
import { tagsApi } from './api'

export function TagsPage() {
  const query = useQuery({ queryKey: postKeys.sub('tags'), queryFn: ({ signal }) => tagsApi.popular(signal) })
  const [filter, setFilter] = useState('')
  const shown = useMemo(() => {
    const needle = filter.trim().toLowerCase().replace(/^#/, '')
    return (query.data ?? []).filter((t) => t.tag.includes(needle))
  }, [query.data, filter])

  return (
    <>
      <PageHeader title="Tags" description="Browse posts by topic." />
      <QueryBoundary query={query} isEmpty={(d) => d.length === 0} empty={<EmptyState icon={Tags} title="No tags yet" description="Tags appear here once people add them to posts." />}>
        {() => (
          <div className="grid gap-4">
            <Input type="search" aria-label="Filter tags" placeholder="Filter tags" value={filter} onChange={(e) => setFilter(e.target.value)} />
            {shown.length === 0 ? (
              <p className="text-sm text-muted">No tag matches “{filter}”.</p>
            ) : (
              <ul className="flex flex-wrap gap-2" aria-label="Tags">
                {shown.map((t) => (
                  <li key={t.tag}>
                    <Link to={paths.tag(t.tag)} className="inline-flex items-center gap-2 rounded-md border border-line bg-surface px-3 py-1.5 text-sm font-semibold hover:bg-sunken">
                      #{t.tag}
                      <span className="font-normal text-muted" aria-label={`${t.count} post${t.count === 1 ? '' : 's'}`}>
                        {t.count}
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
      </QueryBoundary>
    </>
  )
}

export function TagPage() {
  const { tag = '' } = useParams()
  const [params, setParams] = useSearchParams()
  const page = Math.max(1, Number.parseInt(params.get('page') ?? '1', 10) || 1)
  const query = useQuery({
    queryKey: postKeys.list({ scope: 'tag', tag, page }),
    queryFn: ({ signal }) => tagsApi.posts(tag, page, signal),
    placeholderData: keepPreviousData,
    enabled: tag !== '',
  })

  return (
    <>
      <PageHeader title={`#${tag}`} breadcrumbs={[{ label: 'Tags', to: paths.tags }, { label: `#${tag}` }]} />
      <QueryBoundary query={query} isEmpty={(d) => d.items.length === 0} empty={<EmptyState icon={Hash} title={`No posts tagged #${tag}`} description="Be the first to post about it." />}>
        {(data) => (
          <>
            <ul className="grid gap-3" aria-label={`Posts tagged ${tag}`}>
              {data.items.map((post) => (
                <li key={post.id}>
                  <PostCard post={post} />
                </li>
              ))}
            </ul>
            <Pagination
              page={data.page}
              pageSize={data.pageSize}
              total={data.total}
              onPageChange={(next) => {
                const copy = new URLSearchParams(params)
                if (next <= 1) copy.delete('page')
                else copy.set('page', String(next))
                setParams(copy)
                window.scrollTo({ top: 0 })
              }}
            />
          </>
        )}
      </QueryBoundary>
    </>
  )
}
