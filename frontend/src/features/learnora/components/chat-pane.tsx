import { ArrowLeft, MoreHorizontal, Pencil, RefreshCw, Sparkles, Trash2, Eraser } from 'lucide-react'
import { useCallback, useState } from 'react'
import { Link, useNavigate } from 'react-router'
import { paths } from '@/app/paths'
import { isApiError } from '@/core/api'
import { Button } from '@/components/ui/button'
import { ConfirmDialog } from '@/components/ui/confirm-dialog'
import { Dialog, DialogContent } from '@/components/ui/dialog'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { EmptyState } from '@/components/ui/empty-state'
import { ErrorState } from '@/components/ui/error-state'
import { Input } from '@/components/ui/input'
import { Skeleton } from '@/components/ui/skeleton'
import { useChat } from '../hooks/use-chat'
import { useClearConversation, useConversation, useDeleteConversation, useQuota, useRegenerateTitle, useRenameConversation } from '../hooks/use-learnora'
import type { Mode } from '../types'
import { Composer } from './composer'
import { MessageList } from './message-list'

interface Props {
  conversationId: number | undefined
  postId?: number
  /** Called just before moving to the conversation this pane created, so the page keeps this pane mounted. */
  onAdopt?: (id: number) => void
}

export function ChatPane({ conversationId, postId, onAdopt }: Props) {
  const navigate = useNavigate()
  const conv = useConversation(conversationId)
  const quota = useQuota()
  const onCreated = useCallback(
    (id: number) => {
      onAdopt?.(id)
      void navigate(paths.learnoraConversation(id), { replace: true })
    },
    [navigate, onAdopt],
  )
  const chat = useChat({ conversationId, onCreated })
  const [mode, setMode] = useState<Mode>('fast_response')

  const notFound = conv.isError && isApiError(conv.error) && conv.error.kind === 'not_found'
  const empty = conv.messages.length === 0 && !chat.pending

  return (
    <section aria-label="Chat" className="flex min-h-0 min-w-0 flex-1 flex-col">
      <header className="flex items-center gap-2 border-b border-line px-3 py-2">
        <Button asChild variant="ghost" size="icon" className="lg:hidden" aria-label="All conversations">
          <Link to={paths.learnora}><ArrowLeft aria-hidden="true" /></Link>
        </Button>
        <h1 className="min-w-0 flex-1 truncate text-base font-bold">{conversationId === undefined ? 'New chat' : (conv.title || 'New conversation')}</h1>
        {conversationId !== undefined && !notFound ? <ConversationMenu id={conversationId} title={conv.title ?? ''} /> : null}
      </header>

      {conversationId !== undefined && conv.isPending ? (
        <div className="grid flex-1 content-start gap-3 p-4" aria-busy="true" aria-label="Loading conversation"><Skeleton className="h-16" /><Skeleton className="h-24" /></div>
      ) : notFound ? (
        <EmptyState title="Conversation not found" description="It may have been deleted." action={<Button asChild><Link to={`${paths.learnora}?new`}>Start a new chat</Link></Button>} />
      ) : conv.isError ? (
        <div className="p-4"><ErrorState error={conv.error} onRetry={() => void conv.refetch()} /></div>
      ) : empty ? (
        <div className="flex flex-1 items-center justify-center p-6">
          <EmptyState icon={Sparkles} title="Ask Learnora anything" description="Homework questions, concepts you’re stuck on, code you want explained. You can attach files too." />
        </div>
      ) : (
        <MessageList messages={conv.messages} pending={chat.pending} hasEarlier={!!conv.hasNextPage} loadingEarlier={conv.isFetchingNextPage} onLoadEarlier={() => void conv.fetchNextPage()} />
      )}

      <p role="status" className="sr-only">{chat.pending ? 'Learnora is replying' : ''}</p>

      {chat.error ? (
        <div role="alert" className="mx-4 mb-2 flex flex-wrap items-center justify-between gap-2 rounded-md border border-danger/40 bg-danger-soft px-3 py-2 text-sm font-medium text-danger">
          <span>{chat.error.message}</span>
          <span className="flex gap-2">
            {chat.error.canRetry ? <Button size="sm" variant="secondary" onClick={() => void chat.retry()}><RefreshCw aria-hidden="true" /> Try again</Button> : null}
            <Button size="sm" variant="ghost" onClick={chat.dismissError}>Dismiss</Button>
          </span>
        </div>
      ) : null}

      {conv.lastIsIncomplete && !chat.busy && !chat.error ? (
        <div className="mx-4 mb-2 flex items-center justify-between gap-2 rounded-md border border-line px-3 py-2 text-sm">
          <span className="text-muted">The last reply was cut short.</span>
          <Button size="sm" variant="secondary" onClick={() => void chat.continueReply(mode)}>Continue the reply</Button>
        </div>
      ) : null}

      <Composer
        busy={chat.busy}
        disabled={notFound || (conversationId !== undefined && conv.isPending)}
        quota={quota.data}
        mode={mode}
        onModeChange={setMode}
        onSend={(text, files) => void chat.send({ text, mode, files, postId })}
        onStop={chat.stop}
      />
    </section>
  )
}

function ConversationMenu({ id, title }: { id: number; title: string }) {
  const navigate = useNavigate()
  const rename = useRenameConversation()
  const regenerate = useRegenerateTitle()
  const clear = useClearConversation()
  const remove = useDeleteConversation()
  const [renaming, setRenaming] = useState(false)
  const [draft, setDraft] = useState(title)
  const [confirm, setConfirm] = useState<'clear' | 'delete'>()

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="ghost" size="icon" aria-label="Conversation actions"><MoreHorizontal aria-hidden="true" /></Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem onSelect={() => { setDraft(title); setRenaming(true) }}><Pencil aria-hidden="true" /> Rename</DropdownMenuItem>
          <DropdownMenuItem onSelect={() => regenerate.mutate(id)}><RefreshCw aria-hidden="true" /> Regenerate title</DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem onSelect={() => setConfirm('clear')}><Eraser aria-hidden="true" /> Clear history</DropdownMenuItem>
          <DropdownMenuItem tone="danger" onSelect={() => setConfirm('delete')}><Trash2 aria-hidden="true" /> Delete conversation</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>

      <Dialog open={renaming} onOpenChange={setRenaming}>
        <DialogContent title="Rename conversation">
          <form
            className="grid grid-cols-1 gap-4 px-5 pb-5"
            onSubmit={async (e) => {
              e.preventDefault()
              if (!draft.trim()) return
              await rename.mutateAsync({ id, title: draft.trim() }).then(() => setRenaming(false), () => undefined)
            }}
          >
            <Input aria-label="Title" value={draft} maxLength={200} onChange={(e) => setDraft(e.target.value)} />
            <div className="flex justify-end gap-2">
              <Button type="button" variant="ghost" onClick={() => setRenaming(false)}>Cancel</Button>
              <Button type="submit" loading={rename.isPending} disabled={!draft.trim()}>Save</Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        open={confirm === 'clear'}
        onOpenChange={(o) => !o && setConfirm(undefined)}
        title="Clear this conversation?"
        description="All messages are removed. The conversation stays in your list."
        confirmLabel="Clear history"
        tone="danger"
        onConfirm={async () => { await clear.mutateAsync(id) }}
      />
      <ConfirmDialog
        open={confirm === 'delete'}
        onOpenChange={(o) => !o && setConfirm(undefined)}
        title="Delete this conversation?"
        description="It is removed from your list."
        confirmLabel="Delete"
        tone="danger"
        onConfirm={async () => { await remove.mutateAsync(id); void navigate(paths.learnora, { replace: true }) }}
      />
    </>
  )
}
