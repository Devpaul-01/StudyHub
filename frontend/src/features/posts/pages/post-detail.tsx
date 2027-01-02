import { Bell, BellOff, Bookmark, CheckCircle2, Flag, Heart, Link2, MessagesSquare, MoreHorizontal, Pencil, Sparkles, Trash2, Undo2, Wand2 } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router'
import { paths } from '@/app/paths'
import { QueryBoundary } from '@/components/feedback/query-boundary'
import { UserAvatar } from '@/components/ui/avatar'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { ConfirmDialog } from '@/components/ui/confirm-dialog'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { ErrorState } from '@/components/ui/error-state'
import { Skeleton } from '@/components/ui/skeleton'
import { toast } from '@/components/ui/toaster'
import { errorMessage } from '@/core/api/errors'
import { cn } from '@/lib/cn'
import { formatCompact, formatDateTime, formatRelativeTime } from '@/lib/format'
import { useDocumentTitle } from '@/lib/use-document-title'
import { postsApi } from '../api'
import { CommentForm } from '../comments/comment-form'
import { CommentThread } from '../comments/comment-thread'
import { ResourceList } from '../components/resource-list'
import { AskLearnoraDialog, RefinePostDialog } from '../components/post-ai-dialogs'
import { ReportDialog } from '../components/report-dialog'
import { RichText } from '../components/rich-text'
import { useComments, useCreateComment } from '../hooks/use-comments'
import { useDeletePost, useToggleBookmark, useToggleFollow, useToggleLike, useToggleSolved } from '../hooks/use-post-actions'
import { usePost } from '../hooks/use-post'
import type { PostDetail } from '../types'

const SOLVABLE = ['question', 'problem']

export function PostDetailPage() {
  const { postId } = useParams()
  const query = usePost(postId)

  // Count the visit once per post. The count is a courtesy; a failure is not worth showing.
  useEffect(() => {
    const id = Number(postId)
    if (Number.isInteger(id) && id > 0) postsApi.recordView(id).catch(() => undefined)
  }, [postId])

  return (
    <QueryBoundary query={query} loading={<DetailSkeleton />}>
      {(detail) => <PostView detail={detail} />}
    </QueryBoundary>
  )
}

function DetailSkeleton() {
  return (
    <div className="grid gap-4" role="status" aria-label="Loading post">
      <Skeleton className="h-6 w-40" />
      <Skeleton className="h-10 w-3/4" />
      <Skeleton className="h-40 w-full" />
    </div>
  )
}

function PostView({ detail }: { detail: PostDetail }) {
  const { post, stats, author, user_interaction: mine, permissions, thread } = detail
  const navigate = useNavigate()
  useDocumentTitle(post.title)
  const like = useToggleLike()
  const bookmark = useToggleBookmark()
  const follow = useToggleFollow(post.id)
  const solved = useToggleSolved(post.id)
  const del = useDeletePost(post.id)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [reporting, setReporting] = useState(false)
  const [asking, setAsking] = useState(false)
  const [refining, setRefining] = useState(false)

  const liked = mine.reaction !== null
  const solvable = SOLVABLE.includes(post.post_type)
  const failed = (e: unknown) => toast.error(errorMessage(e))

  async function copyLink() {
    try {
      await navigator.clipboard.writeText(window.location.href)
      toast.success('Link copied')
    } catch {
      toast.error('Couldn’t copy the link. Copy it from the address bar.')
    }
  }

  return (
    <article className="mx-auto grid max-w-3xl gap-5">
      <header className="grid gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <Badge tone="primary">{post.post_type.charAt(0).toUpperCase() + post.post_type.slice(1)}</Badge>
          {post.is_solved ? (
            <Badge tone="success">
              <CheckCircle2 aria-hidden="true" /> Solved
            </Badge>
          ) : null}
          {post.is_locked ? <Badge tone="warning">Comments locked</Badge> : null}
          {post.department ? <Badge>{post.department}</Badge> : null}
        </div>
        <h1 className="font-title text-3xl leading-tight break-words sm:text-4xl">{post.title}</h1>
        <div className="flex items-center gap-3 text-sm">
          {author ? <UserAvatar name={author.name} src={author.avatar} size="sm" /> : null}
          <p className="min-w-0">
            {author?.username ? (
              <Link to={paths.profile(author.username)} className="font-semibold hover:underline">
                {author.name}
              </Link>
            ) : (
              <span className="font-semibold">{author?.name ?? 'Deleted user'}</span>
            )}
            <span className="text-muted">
              {' · '}
              <time dateTime={post.posted_at} title={formatDateTime(post.posted_at)}>
                {formatRelativeTime(post.posted_at)}
              </time>
              {post.edited_at ? ` · edited ${formatRelativeTime(post.edited_at)}` : ''}
              {' · '}
              {formatCompact(stats.views)} views
            </span>
          </p>
        </div>
      </header>

      <RichText text={post.text_content} className="text-base leading-relaxed" />
      <ResourceList resources={post.resources} />

      {post.tags?.length ? (
        <ul className="flex flex-wrap gap-1.5" aria-label="Tags">
          {post.tags.map((tag) => (
            <li key={tag}>
              <Link to={paths.tag(tag)} className="rounded-sm bg-sunken px-2 py-1 text-sm font-semibold text-muted hover:text-fg">
                #{tag}
              </Link>
            </li>
          ))}
        </ul>
      ) : null}

      {thread ? (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-line bg-surface p-3">
          <p className="text-sm text-muted">This post has a study thread.</p>
          <Button asChild variant="secondary" size="sm">
            <Link to={paths.thread(thread.id)}>
              <MessagesSquare aria-hidden="true" /> {thread.is_member ? 'Open study thread' : 'View study thread'}
            </Link>
          </Button>
        </div>
      ) : null}

      <div className="flex flex-wrap items-center gap-1 border-y border-line py-2">
        <Button variant="ghost" size="sm" className={cn('px-2', liked && 'text-danger')} aria-pressed={liked} aria-label={liked ? `Unlike, ${stats.reactions_count} likes` : `Like, ${stats.reactions_count} likes`} onClick={() => like.mutate({ postId: post.id, liked: !liked }, { onError: failed })}>
          <Heart className={cn(liked && 'fill-current')} aria-hidden="true" /> {formatCompact(stats.reactions_count)}
        </Button>
        <Button variant="ghost" size="sm" className={cn('px-2', mine.bookmarked && 'text-primary')} aria-pressed={mine.bookmarked} aria-label={mine.bookmarked ? 'Remove bookmark' : 'Bookmark'} onClick={() => bookmark.mutate({ postId: post.id, bookmarked: !mine.bookmarked }, { onError: failed })}>
          <Bookmark className={cn(mine.bookmarked && 'fill-current')} aria-hidden="true" /> {mine.bookmarked ? 'Saved' : 'Save'}
        </Button>
        {!mine.is_author ? (
          <Button variant="ghost" size="sm" className="px-2" aria-pressed={mine.following} onClick={() => follow.mutate(!mine.following, { onError: failed })}>
            {mine.following ? <BellOff aria-hidden="true" /> : <Bell aria-hidden="true" />} {mine.following ? 'Following' : 'Follow'}
          </Button>
        ) : null}
        <span className="flex-1" />
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="ghost" size="sm" className="px-2" aria-label="Post options">
              <MoreHorizontal aria-hidden="true" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem onSelect={() => void copyLink()}>
              <Link2 aria-hidden="true" /> Copy link
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => setAsking(true)}>
              <Sparkles aria-hidden="true" /> Ask Learnora
            </DropdownMenuItem>
            {mine.is_author ? (
              <DropdownMenuItem onSelect={() => setRefining(true)}>
                <Wand2 aria-hidden="true" /> Refine with AI
              </DropdownMenuItem>
            ) : null}
            {permissions.can_edit ? (
              <DropdownMenuItem onSelect={() => navigate(paths.editPost(post.id))}>
                <Pencil aria-hidden="true" /> Edit
              </DropdownMenuItem>
            ) : null}
            {permissions.can_mark_solved && solvable ? (
              <DropdownMenuItem onSelect={() => solved.mutate(!post.is_solved, { onError: failed })}>
                {post.is_solved ? <Undo2 aria-hidden="true" /> : <CheckCircle2 aria-hidden="true" />} {post.is_solved ? 'Mark as unsolved' : 'Mark as solved'}
              </DropdownMenuItem>
            ) : null}
            {!mine.is_author ? (
              <DropdownMenuItem onSelect={() => setReporting(true)}>
                <Flag aria-hidden="true" /> Report
              </DropdownMenuItem>
            ) : null}
            {permissions.can_delete ? (
              <>
                <DropdownMenuSeparator />
                <DropdownMenuItem tone="danger" onSelect={() => setConfirmDelete(true)}>
                  <Trash2 aria-hidden="true" /> Delete
                </DropdownMenuItem>
              </>
            ) : null}
          </DropdownMenuContent>
        </DropdownMenu>
      </div>

      <CommentsSection postId={post.id} commentsCount={stats.comments_count} canComment={permissions.can_comment && !post.is_locked} canPickSolution={permissions.can_mark_solved && solvable} />

      <ReportDialog postId={post.id} open={reporting} onOpenChange={setReporting} />
      <AskLearnoraDialog postId={post.id} open={asking} onOpenChange={setAsking} />
      {mine.is_author ? <RefinePostDialog postId={post.id} original={{ title: post.title, content: post.text_content }} open={refining} onOpenChange={setRefining} /> : null}
      <ConfirmDialog
        open={confirmDelete}
        onOpenChange={setConfirmDelete}
        title="Delete this post?"
        description="The post and its comments will be removed. This can’t be undone."
        confirmLabel="Delete post"
        tone="danger"
        onConfirm={async () => {
          try {
            await del.mutateAsync()
          } catch (e) {
            failed(e)
            throw e
          }
          toast.success('Post deleted')
          navigate(paths.home, { replace: true })
        }}
      />
    </article>
  )
}

function CommentsSection({ postId, commentsCount, canComment, canPickSolution }: { postId: number; commentsCount: number; canComment: boolean; canPickSolution: boolean }) {
  const thread = useComments(postId)
  const create = useCreateComment(postId)

  return (
    <section aria-labelledby="comments-heading" className="grid gap-4">
      <h2 id="comments-heading" className="text-lg font-bold">
        {commentsCount === 1 ? '1 comment' : `${commentsCount} comments`}
      </h2>
      {canComment ? <CommentForm label="Add a comment" submitLabel="Comment" onSubmit={(text, resources) => create.mutateAsync({ text_content: text, ...(resources.length ? { resources } : {}) })} /> : <p className="text-sm text-muted">Comments are turned off for this post.</p>}

      {thread.isPending ? (
        <div className="grid gap-3" role="status" aria-label="Loading comments">
          <Skeleton className="h-16 w-full" />
          <Skeleton className="h-16 w-full" />
        </div>
      ) : thread.isError && !thread.data ? (
        <ErrorState compact error={thread.error} onRetry={() => void thread.refetch()} />
      ) : thread.comments.length === 0 ? (
        <p className="text-sm text-muted">No comments yet. Start the conversation.</p>
      ) : (
        <>
          <CommentThread comments={thread.comments} postId={postId} canComment={canComment} canPickSolution={canPickSolution} />
          {thread.hasNextPage ? (
            <Button variant="secondary" className="justify-self-center" loading={thread.isFetchingNextPage} onClick={() => void thread.fetchNextPage()}>
              Show more comments
            </Button>
          ) : null}
        </>
      )}
    </section>
  )
}
