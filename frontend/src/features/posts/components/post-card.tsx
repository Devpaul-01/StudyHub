import { Bookmark, Heart, MessageSquare, Pin } from 'lucide-react'
import { Link } from 'react-router'
import { UserAvatar } from '@/components/ui/avatar'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardBody } from '@/components/ui/card'
import { cn } from '@/lib/cn'
import { formatCompact, formatRelativeTime } from '@/lib/format'
import { paths } from '@/app/paths'
import { useToggleBookmark, useToggleLike } from '../hooks/use-post-actions'
import type { PostCardData } from '../types'

export interface PostCardProps {
  post: PostCardData
  className?: string
}

const TYPE_LABEL: Record<string, string> = {
  question: 'Question',
  discussion: 'Discussion',
  announcement: 'Announcement',
  resource: 'Resource',
  problem: 'Problem',
}

/**
 * A post in a list. The like and bookmark buttons appear when the payload carries the viewer's
 * own interactions (`user_interactions`: feed, my posts, search), so an embed that only has a
 * title and an author still renders as a plain link card.
 */
export function PostCard({ post, className }: PostCardProps) {
  const like = useToggleLike()
  const bookmark = useToggleBookmark()
  const mine = post.user_interactions
  const author = post.author
  const typeLabel = post.post_type ? (TYPE_LABEL[post.post_type] ?? post.post_type) : null

  return (
    <Card className={className}>
      <CardBody className="grid gap-3">
        <div className="flex items-center gap-3">
          {author ? <UserAvatar name={author.name} src={author.avatar} size="sm" /> : null}
          <p className="min-w-0 flex-1 truncate text-sm">
            {author ? (
              author.username ? (
                <Link to={paths.profile(author.username)} className="font-semibold hover:underline">
                  {author.name}
                </Link>
              ) : (
                <span className="font-semibold">{author.name}</span>
              )
            ) : null}
            {post.posted_at ? <span className="text-muted">{author ? ' · ' : ''}{formatRelativeTime(post.posted_at)}</span> : null}
            {post.department ? <span className="text-muted"> · {post.department}</span> : null}
          </p>
          {post.is_pinned ? (
            <Badge tone="neutral">
              <Pin aria-hidden="true" /> Pinned
            </Badge>
          ) : null}
        </div>

        <div className="grid gap-1.5">
          <div className="flex flex-wrap items-center gap-2">
            {typeLabel ? <Badge tone="primary">{typeLabel}</Badge> : null}
            {post.is_solved ? <Badge tone="success">Solved</Badge> : null}
          </div>
          <h3 className="text-base font-bold break-words">
            <Link to={paths.post(post.id)} className="hover:underline">
              {post.title}
            </Link>
          </h3>
          {post.excerpt ? <p className="line-clamp-3 text-sm break-words text-muted">{post.excerpt}</p> : null}
        </div>

        {post.tags?.length ? (
          <ul className="flex flex-wrap gap-1.5" aria-label="Tags">
            {post.tags.slice(0, 5).map((tag) => (
              <li key={tag}>
                <Link to={paths.tag(tag)} className="rounded-sm bg-sunken px-2 py-0.5 text-xs font-semibold text-muted hover:text-fg">
                  #{tag}
                </Link>
              </li>
            ))}
          </ul>
        ) : null}

        <div className="flex items-center gap-1 text-sm text-muted">
          {mine ? (
            <Button
              variant="ghost"
              size="sm"
              className={cn('px-2', mine.user_reacted && 'text-danger')}
              aria-pressed={mine.user_reacted}
              aria-label={mine.user_reacted ? `Unlike, ${post.reactions_count ?? 0} likes` : `Like, ${post.reactions_count ?? 0} likes`}
              onClick={() => like.mutate({ postId: post.id, liked: !mine.user_reacted })}
            >
              <Heart className={cn(mine.user_reacted && 'fill-current')} aria-hidden="true" />
              {formatCompact(post.reactions_count ?? 0)}
            </Button>
          ) : post.reactions_count !== undefined ? (
            <span className="inline-flex items-center gap-1.5 px-2">
              <Heart className="size-4" aria-hidden="true" /> {formatCompact(post.reactions_count)}
            </span>
          ) : null}

          {post.comments_count !== undefined ? (
            <Link to={paths.post(post.id)} className="inline-flex h-8 items-center gap-1.5 rounded-md px-2 font-semibold hover:bg-sunken" aria-label={`${post.comments_count} comments`}>
              <MessageSquare className="size-4" aria-hidden="true" /> {formatCompact(post.comments_count)}
            </Link>
          ) : null}

          <span className="flex-1" />

          {mine ? (
            <Button
              variant="ghost"
              size="sm"
              className={cn('px-2', mine.bookmarked && 'text-primary')}
              aria-pressed={mine.bookmarked}
              aria-label={mine.bookmarked ? 'Remove bookmark' : 'Bookmark'}
              onClick={() => bookmark.mutate({ postId: post.id, bookmarked: !mine.bookmarked })}
            >
              <Bookmark className={cn(mine.bookmarked && 'fill-current')} aria-hidden="true" />
            </Button>
          ) : null}
        </div>
      </CardBody>
    </Card>
  )
}
