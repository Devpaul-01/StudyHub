import { FileText, PenSquare } from 'lucide-react'
import { Link, useSearchParams } from 'react-router'
import { paths } from '@/app/paths'
import { QueryBoundary } from '@/components/feedback/query-boundary'
import { Button } from '@/components/ui/button'
import { EmptyState } from '@/components/ui/empty-state'
import { PageHeader } from '@/components/ui/page-header'
import { Pagination } from '@/components/ui/pagination'
import { PostCard } from '@/features/posts/public'
import { useMyPosts } from '../hooks/use-my-posts'

export function MyPostsPage() {
  const [params, setParams] = useSearchParams()
  const page = Math.max(1, Number.parseInt(params.get('page') ?? '1', 10) || 1)
  const query = useMyPosts(page)

  return (
    <>
      <PageHeader
        title="My posts"
        description="Everything you’ve written."
        actions={
          <Button asChild>
            <Link to={paths.newPost}>
              <PenSquare aria-hidden="true" /> New post
            </Link>
          </Button>
        }
      />
      <QueryBoundary
        query={query}
        isEmpty={(d) => d.items.length === 0 && d.total === 0}
        empty={
          <EmptyState
            icon={FileText}
            title="You haven’t posted yet"
            description="Ask a question or share something you’ve learned. Your posts will be listed here."
            action={
              <Button asChild>
                <Link to={paths.newPost}>Write your first post</Link>
              </Button>
            }
          />
        }
      >
        {(data) => (
          <>
            <ul className="grid gap-3" aria-label="Your posts">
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
