import { CheckCircle2, CornerDownRight, Heart, MoreHorizontal, Pencil, ThumbsUp, Trash2 } from 'lucide-react'
import { useState } from 'react'
import { Link } from 'react-router'
import { paths } from '@/app/paths'
import { UserAvatar } from '@/components/ui/avatar'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { ConfirmDialog } from '@/components/ui/confirm-dialog'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { toast } from '@/components/ui/toaster'
import { errorMessage } from '@/core/api/errors'
import { cn } from '@/lib/cn'
import { formatCompact, formatRelativeTime } from '@/lib/format'
import { ResourceList } from '../components/resource-list'
import { RichText } from '../components/rich-text'
import { useCreateComment, useDeleteComment, useEditComment, useSolution, useToggleCommentLike, useToggleHelpful } from '../hooks/use-comments'
import type { PostComment, PostResource } from '../types'
import { CommentForm } from './comment-form'

interface ThreadContext {
  postId: number
  canComment: boolean
  /** The viewer may accept an answer (post author, question or problem). */
  canPickSolution: boolean
}

export function CommentThread({ comments, ...ctx }: ThreadContext & { comments: PostComment[] }) {
  return (
    <ul className="grid gap-4" aria-label="Comments">
      {comments.map((c) => (
        <li key={c.id}>
          <CommentItem comment={c} ctx={ctx} />
          {c.replies.length > 0 ? (
            <ul className="mt-3 ml-4 grid gap-3 border-l-2 border-line pl-4 sm:ml-8" aria-label={`Replies to ${c.author.name}`}>
              {c.replies.map((r) => (
                <li key={r.id}>
                  <CommentItem comment={r} ctx={ctx} />
                </li>
              ))}
            </ul>
          ) : null}
        </li>
      ))}
    </ul>
  )
}

const sameFiles = (a: PostResource[], b: PostResource[] | null | undefined) => a.length === (b ?? []).length && a.every((r, i) => r.url === b?.[i]?.url)

function CommentItem({ comment: c, ctx }: { comment: PostComment; ctx: ThreadContext }) {
  const [mode, setMode] = useState<'view' | 'reply' | 'edit'>('view')
  const [confirmDelete, setConfirmDelete] = useState(false)
  const like = useToggleCommentLike(ctx.postId)
  const helpful = useToggleHelpful(ctx.postId)
  const reply = useCreateComment(ctx.postId)
  const edit = useEditComment(ctx.postId)
  const remove = useDeleteComment(ctx.postId)
  const solution = useSolution(ctx.postId)

  if (c.is_deleted) {
    return <p className="rounded-md border border-dashed border-line px-3 py-2 text-sm text-muted">This comment was deleted.</p>
  }

  const canReply = ctx.canComment && c.can_reply
  const showMenu = c.is_you || ctx.canPickSolution
  const failed = (e: unknown) => toast.error(errorMessage(e))

  return (
    <article className={cn('grid gap-2 rounded-md', c.is_solution && 'border border-success/40 bg-success-soft p-3')} aria-label={`Comment by ${c.author.name}`}>
      <header className="flex items-center gap-2 text-sm">
        <UserAvatar name={c.author.name} src={c.author.avatar} size="xs" />
        {c.author.username ? (
          <Link to={paths.profile(c.author.username)} className="font-semibold hover:underline">
            {c.author.name}
          </Link>
        ) : (
          <span className="font-semibold">{c.author.name}</span>
        )}
        {c.is_op ? <Badge tone="primary">Author</Badge> : null}
        {c.is_solution ? (
          <Badge tone="success">
            <CheckCircle2 aria-hidden="true" /> Solution
          </Badge>
        ) : null}
        <span className="text-muted">{formatRelativeTime(c.posted_at)}</span>
        <span className="flex-1" />
        {showMenu ? (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="ghost" size="sm" className="px-2" aria-label="Comment options">
                <MoreHorizontal aria-hidden="true" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              {ctx.canPickSolution && c.depth_level === 0 ? (
                <DropdownMenuItem onSelect={() => solution.mutate({ commentId: c.id, solution: !c.is_solution }, { onError: failed })}>
                  <CheckCircle2 aria-hidden="true" /> {c.is_solution ? 'Remove as solution' : 'Mark as solution'}
                </DropdownMenuItem>
              ) : null}
              {c.is_you ? (
                <>
                  <DropdownMenuItem onSelect={() => setMode('edit')}>
                    <Pencil aria-hidden="true" /> Edit
                  </DropdownMenuItem>
                  <DropdownMenuItem tone="danger" onSelect={() => setConfirmDelete(true)}>
                    <Trash2 aria-hidden="true" /> Delete
                  </DropdownMenuItem>
                </>
              ) : null}
            </DropdownMenuContent>
          </DropdownMenu>
        ) : null}
      </header>

      {mode === 'edit' ? (
        <CommentForm
          label="Edit your comment"
          submitLabel="Save"
          initial={c.text_content}
          initialResources={c.resources}
          autoFocus
          onCancel={() => setMode('view')}
          onSubmit={async (text, resources) => {
            if (text !== c.text_content || !sameFiles(resources, c.resources)) await edit.mutateAsync({ id: c.id, text, resources })
            setMode('view')
          }}
        />
      ) : (
        <>
          <RichText text={c.text_content} className="text-sm" />
          <ResourceList resources={c.resources} />
        </>
      )}

      <footer className="flex flex-wrap items-center gap-1 text-sm text-muted">
        <Button variant="ghost" size="sm" className={cn('px-2', c.liked && 'text-danger')} aria-pressed={c.liked} aria-label={c.liked ? `Unlike comment, ${c.likes_count} likes` : `Like comment, ${c.likes_count} likes`} onClick={() => like.mutate(c, { onError: failed })}>
          <Heart className={cn(c.liked && 'fill-current')} aria-hidden="true" /> {formatCompact(c.likes_count)}
        </Button>
        {/* You cannot mark your own comment helpful (the server refuses it), so the control is a plain count. */}
        {c.is_you ? (
          c.helpful_count > 0 ? (
            <span className="inline-flex items-center gap-1.5 px-2">
              <ThumbsUp className="size-4" aria-hidden="true" /> {formatCompact(c.helpful_count)} helpful
            </span>
          ) : null
        ) : (
          <Button variant="ghost" size="sm" className={cn('px-2', c.marked_helpful && 'text-primary')} aria-pressed={c.marked_helpful} aria-label={c.marked_helpful ? 'Unmark as helpful' : 'Mark as helpful'} onClick={() => helpful.mutate(c, { onError: failed })}>
            <ThumbsUp className={cn(c.marked_helpful && 'fill-current')} aria-hidden="true" /> {c.helpful_count > 0 ? formatCompact(c.helpful_count) : 'Helpful'}
          </Button>
        )}
        {canReply ? (
          <Button variant="ghost" size="sm" className="px-2" onClick={() => setMode(mode === 'reply' ? 'view' : 'reply')}>
            <CornerDownRight aria-hidden="true" /> Reply
          </Button>
        ) : null}
      </footer>

      {mode === 'reply' ? (
        <div className="mt-1">
          <CommentForm
            label={`Reply to ${c.author.name}`}
            submitLabel="Reply"
            autoFocus
            onCancel={() => setMode('view')}
            onSubmit={async (text, resources) => {
              await reply.mutateAsync({ text_content: text, parent_id: c.id, ...(resources.length ? { resources } : {}) })
              setMode('view')
            }}
          />
        </div>
      ) : null}

      <ConfirmDialog
        open={confirmDelete}
        onOpenChange={setConfirmDelete}
        title="Delete this comment?"
        description="This can’t be undone. Replies to it stay visible."
        confirmLabel="Delete"
        tone="danger"
        onConfirm={async () => {
          try {
            await remove.mutateAsync(c.id)
          } catch (e) {
            failed(e)
            throw e
          }
        }}
      />
    </article>
  )
}
