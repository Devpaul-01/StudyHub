import { Link } from 'react-router'
import { Badge } from '@/components/ui/badge'
import { Card, CardBody } from '@/components/ui/card'
import { formatRelativeTime } from '@/lib/format'
import { paths } from '@/app/paths'
import type { PostCardData } from '../types'

export interface PostCardProps {
  post: PostCardData
  className?: string
}

/**
 * A post in a list. Slice 1 is the minimal version other features can embed today (title link,
 * type, author, counts); the full card (reactions, bookmark, menu) replaces the body in the feed
 * slice without changing this signature.
 */
export function PostCard({ post, className }: PostCardProps) {
  return (
    <Card className={className}>
      <CardBody className="space-y-2">
        <div className="flex flex-wrap items-center gap-2">
          {post.post_type ? <Badge tone="primary">{post.post_type}</Badge> : null}
          {post.is_solved ? <Badge tone="success">Solved</Badge> : null}
        </div>
        <h3 className="text-base font-bold">
          <Link to={paths.post(post.id)} className="hover:underline">
            {post.title}
          </Link>
        </h3>
        {post.excerpt ? <p className="line-clamp-3 text-sm text-muted">{post.excerpt}</p> : null}
        <p className="text-xs text-muted">
          {post.author ? (
            post.author.username ? (
              <Link to={paths.profile(post.author.username)} className="font-semibold hover:underline">
                {post.author.name}
              </Link>
            ) : (
              <span className="font-semibold">{post.author.name}</span>
            )
          ) : null}
          {post.posted_at ? <> · {formatRelativeTime(post.posted_at)}</> : null}
          {post.comments_count !== undefined ? <> · {post.comments_count} comments</> : null}
        </p>
      </CardBody>
    </Card>
  )
}
