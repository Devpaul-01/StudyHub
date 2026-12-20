import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { ArrowLeft, Ban, Images, MoreVertical, Search, Trash2 } from 'lucide-react'
import { Fragment, useLayoutEffect, useRef, useState } from 'react'
import { Link } from 'react-router'
import { paths } from '@/app/paths'
import { UserAvatar } from '@/components/ui/avatar'
import { Button } from '@/components/ui/button'
import { ConfirmDialog } from '@/components/ui/confirm-dialog'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { EmptyState } from '@/components/ui/empty-state'
import { ErrorState } from '@/components/ui/error-state'
import { Skeleton } from '@/components/ui/skeleton'
import { ConnectButton, useInvalidateConnections } from '@/features/connections/public'
import { formatDate, formatRelativeTime, parseServerDate } from '@/lib/format'
import { blockFromConversation, canMessageKey, conversationsKey, getCanMessage } from '../api'
import { unreadIncomingIds } from '../cache'
import { useConversations } from '../hooks/use-conversations'
import { useClearConversation } from '../hooks/use-message-actions'
import { useMarkConversationRead } from '../hooks/use-mark-read'
import { useSendMessage } from '../hooks/use-send-message'
import { useThread } from '../hooks/use-thread'
import { useIsTyping } from '../hooks/use-typing'
import type { Partner } from '../types'
import { Composer } from './composer'
import { ConversationSearchDialog, SharedMediaDialog } from './conversation-dialogs'
import { MessageBubble } from './message-bubble'
import { ReportMessageDialog } from './report-message-dialog'

const NEAR_BOTTOM_PX = 160

export function ConversationView({ partnerId }: { partnerId: number }) {
  const conversations = useConversations()
  const conv = conversations.data?.conversations.find((c) => c.partner.id === partnerId)

  if (conversations.isPending) return <ViewSkeleton />
  if (conversations.isError) return <ErrorState error={conversations.error} onRetry={() => void conversations.refetch()} />
  // Not in the list means not connected (or no such person): explain why instead of an empty chat.
  if (!conv) return <CannotMessage partnerId={partnerId} />
  return <Thread partner={conv.partner} online={conv.partner_online} blockedByMe={conv.is_blocked_by_me} blockedByPartner={conv.blocked_by_partner} unread={conv.unread_count} />
}

function ViewSkeleton() {
  return (
    <div className="grid gap-3 p-4" aria-busy="true" aria-label="Loading conversation">
      <Skeleton className="h-12 w-2/3" />
      <Skeleton className="h-10 w-1/2 justify-self-end" />
      <Skeleton className="h-10 w-1/3" />
    </div>
  )
}

function CannotMessage({ partnerId }: { partnerId: number }) {
  const query = useQuery({ queryKey: canMessageKey(partnerId), queryFn: ({ signal }) => getCanMessage(partnerId, signal) })
  return (
    <div className="grid flex-1 place-items-center p-6">
      <div className="grid max-w-sm gap-3 text-center">
        <Link to={paths.messages} className="text-sm font-semibold text-primary md:hidden">← All messages</Link>
        <EmptyState
          title="You can't message this person yet"
          description={query.isPending ? 'Checking…' : (query.data?.reason ?? 'They may not exist, or you are not connected.')}
          action={query.data?.can_connect ? <ConnectButton userId={partnerId} size="md" /> : undefined}
        />
      </div>
    </div>
  )
}

interface ThreadProps {
  partner: Partner
  online: boolean
  blockedByMe: boolean
  blockedByPartner: boolean
  unread: number
}

function Thread({ partner, online, blockedByMe, blockedByPartner, unread }: ThreadProps) {
  const thread = useThread(partner.id)
  const { send, retry, discard, connected } = useSendMessage(partner.id)
  const typing = useIsTyping(partner.id)
  const clear = useClearConversation(partner.id)
  const [reportId, setReportId] = useState<number | null>(null)
  const [confirmClear, setConfirmClear] = useState(false)
  const [confirmBlock, setConfirmBlock] = useState(false)
  const [panel, setPanel] = useState<'search' | 'media' | null>(null)
  const qc = useQueryClient()
  const refreshConnections = useInvalidateConnections()
  const block = useMutation({
    mutationFn: () => blockFromConversation(partner.id),
    meta: { successMessage: `${partner.name} is blocked` },
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: conversationsKey() })
      void refreshConnections()
    },
  })

  useMarkConversationRead(partner.id, unreadIncomingIds(thread.messages), unread, thread.isSuccess)

  // ---- scrolling: stick to the bottom for new messages, keep position when older ones load ----
  const scroller = useRef<HTMLDivElement>(null)
  const stick = useRef(true)
  const prevHeight = useRef<number | null>(null)
  const count = thread.messages.length
  const lastMine = thread.messages.at(-1)?.from_me ?? false

  useLayoutEffect(() => {
    const el = scroller.current
    if (!el) return
    if (prevHeight.current !== null) {
      el.scrollTop = el.scrollHeight - prevHeight.current
      prevHeight.current = null
    } else if (stick.current || lastMine) {
      el.scrollTop = el.scrollHeight
    }
  }, [count, lastMine, typing])

  const onScroll = () => {
    const el = scroller.current
    if (el) stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < NEAR_BOTTOM_PX
  }
  const loadEarlier = () => {
    prevHeight.current = scroller.current?.scrollHeight ?? null
    void thread.fetchNextPage()
  }

  const status = typing ? 'typing…' : online ? 'Online' : partner.last_active ? `Active ${formatRelativeTime(partner.last_active)}` : ''
  const blocked = blockedByMe || thread.isBlockedByMe
  const cannot = blocked || blockedByPartner || thread.blockedByPartner

  const dayOf = (iso: string | null) => parseServerDate(iso)?.toDateString() ?? ''
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <header className="flex items-center gap-3 border-b border-line bg-surface px-3 py-2">
        <Button asChild variant="ghost" size="icon" className="md:hidden"><Link to={paths.messages} aria-label="Back to conversations"><ArrowLeft aria-hidden="true" /></Link></Button>
        <UserAvatar name={partner.name} src={partner.avatar} size="md" />
        <div className="grid min-w-0 flex-1">
          <Link to={paths.profile(partner.username)} className="truncate font-bold hover:underline">{partner.name}</Link>
          <p className="truncate text-sm text-muted" aria-live="polite">{status}</p>
        </div>
        <DropdownMenu>
          <DropdownMenuTrigger asChild><Button variant="ghost" size="icon" aria-label="Conversation options"><MoreVertical aria-hidden="true" /></Button></DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem onSelect={() => setPanel('search')}><Search aria-hidden="true" />Search</DropdownMenuItem>
            <DropdownMenuItem onSelect={() => setPanel('media')}><Images aria-hidden="true" />Shared media</DropdownMenuItem>
            <DropdownMenuItem tone="danger" onSelect={() => setConfirmClear(true)}><Trash2 aria-hidden="true" />Clear conversation</DropdownMenuItem>
            {!blocked ? <DropdownMenuItem tone="danger" onSelect={() => setConfirmBlock(true)}><Ban aria-hidden="true" />Block</DropdownMenuItem> : null}
          </DropdownMenuContent>
        </DropdownMenu>
      </header>

      <div ref={scroller} onScroll={onScroll} role="log" aria-label={`Conversation with ${partner.name}`} className="min-h-0 flex-1 overflow-y-auto px-3 py-4">
        {thread.isPending ? <ViewSkeleton /> : null}
        {thread.isError ? <ErrorState error={thread.error} onRetry={() => void thread.refetch()} compact /> : null}
        {thread.isSuccess ? (
          <>
            {thread.hasNextPage ? (
              <div className="mb-4 flex justify-center"><Button variant="secondary" size="sm" loading={thread.isFetchingNextPage} onClick={loadEarlier}>Load earlier messages</Button></div>
            ) : null}
            {count === 0 ? <EmptyState title="No messages yet" description={`Say hello to ${partner.name}.`} /> : (
              <ul className="grid gap-3">
                {thread.messages.map((m, i) => {
                  const showDay = i === 0 || dayOf(m.sent_at) !== dayOf(thread.messages[i - 1]!.sent_at)
                  return (
                    <Fragment key={m.client_temp_id ?? m.id}>
                      {showDay && m.sent_at ? <li role="separator" className="py-1 text-center text-xs font-semibold text-muted">{formatDate(m.sent_at)}</li> : null}
                      <MessageBubble message={m} partnerId={partner.id} onRetry={retry} onDiscard={discard} onReport={setReportId} />
                    </Fragment>
                  )
                })}
              </ul>
            )}
            {typing ? <p className="mt-3 text-sm text-muted" role="status">{partner.name} is typing…</p> : null}
          </>
        ) : null}
      </div>

      {cannot ? (
        <p className="border-t border-line bg-sunken p-4 text-center text-sm text-muted">
          {blocked ? <>You blocked {partner.name}. <Link className="font-semibold text-primary underline" to={`${paths.connections}?tab=blocked`}>Unblock them</Link> to send messages.</> : `You can't send messages to ${partner.name}.`}
        </p>
      ) : (
        <Composer key={partner.id} partnerId={partner.id} connected={connected && thread.isSuccess} onSend={send} />
      )}

      <ReportMessageDialog messageId={reportId} onClose={() => setReportId(null)} />
      <ConversationSearchDialog open={panel === 'search'} onOpenChange={(o) => setPanel(o ? 'search' : null)} partnerId={partner.id} partnerName={partner.name} />
      <SharedMediaDialog open={panel === 'media'} onOpenChange={(o) => setPanel(o ? 'media' : null)} partnerId={partner.id} partnerName={partner.name} />
      <ConfirmDialog
        open={confirmBlock}
        onOpenChange={setConfirmBlock}
        title={`Block ${partner.name}?`}
        description="You will be disconnected, and neither of you can message the other. You can unblock them from Connections."
        confirmLabel="Block"
        tone="danger"
        onConfirm={async () => { await block.mutateAsync() }}
      />
      <ConfirmDialog
        open={confirmClear}
        onOpenChange={setConfirmClear}
        title="Clear this conversation?"
        description={`Your copy of the messages with ${partner.name} is removed. They keep theirs.`}
        confirmLabel="Clear"
        tone="danger"
        onConfirm={async () => { await clear.mutateAsync() }}
      />
    </div>
  )
}
