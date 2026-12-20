import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { ArrowLeft, FileText, LogOut, MoreVertical, Pin, Search, Settings, UserPlus, Users } from 'lucide-react'
import { Fragment, useLayoutEffect, useRef, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router'
import { paths } from '@/app/paths'
import { QueryBoundary } from '@/components/feedback/query-boundary'
import { UserAvatar } from '@/components/ui/avatar'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { ConfirmDialog } from '@/components/ui/confirm-dialog'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { EmptyState } from '@/components/ui/empty-state'
import { ErrorState } from '@/components/ui/error-state'
import { Skeleton } from '@/components/ui/skeleton'
import { useCurrentUser } from '@/core/auth/use-auth'
import { formatDate, parseServerDate } from '@/lib/format'
import { useDocumentTitle } from '@/lib/use-document-title'
import { getThreadDetail, leaveThread, threadDetailKey, threadKeys } from '../api'
import { JoinThreadButton } from '../components/join-thread-button'
import { AddPeopleDialog } from '../room/add-people-dialog'
import { Composer } from '../room/composer'
import { MeetingNotesDialog } from '../room/meeting-notes-dialog'
import { MessageItem } from '../room/message-item'
import { MembersDialog, PinnedDialog, SearchDialog } from '../room/panels'
import { useRoomRealtime } from '../room/realtime'
import { useMarkThreadRead, useRoomChat, useRoomPinned, useSendRoomMessage, useTypingUsers } from '../room/use-room-chat'
import type { RoomMessage, ThreadDetailResponse } from '../types'

const NEAR_BOTTOM_PX = 160

export function ThreadRoomPage() {
  const { threadId } = useParams()
  const id = Number(threadId)
  const valid = Number.isInteger(id) && id > 0
  const query = useQuery({ queryKey: threadDetailKey(id), queryFn: ({ signal }) => getThreadDetail(id, signal), enabled: valid })
  useDocumentTitle(query.data?.thread.title ?? 'Thread')

  if (!valid) return <ErrorState title="Thread not found" description="This link doesn't point to a thread." />
  return (
    <QueryBoundary query={query}>
      {(detail) => (detail.user_status.is_member ? <Room key={id} detail={detail} /> : <JoinGate detail={detail} />)}
    </QueryBoundary>
  )
}

/** What a non-member sees: the thread's public face and a way in. */
function JoinGate({ detail }: { detail: ThreadDetailResponse }) {
  const { thread, user_status: status } = detail
  return (
    <div className="mx-auto grid max-w-xl gap-4 py-8">
      <Link to={paths.threads} className="inline-flex items-center gap-1 text-sm font-semibold text-primary"><ArrowLeft className="size-4" aria-hidden="true" />All threads</Link>
      <div className="grid gap-3 rounded-lg border border-line bg-surface p-6">
        <div className="flex items-center gap-3">
          <UserAvatar name={thread.title} src={thread.avatar} size="lg" />
          <div className="grid min-w-0">
            <h1 className="font-title text-2xl break-words">{thread.title}</h1>
            <p className="text-sm text-muted">{thread.member_count}/{thread.max_members} members{thread.department ? ` · ${thread.department}` : ''}</p>
          </div>
        </div>
        {thread.description ? <p className="break-words whitespace-pre-wrap">{thread.description}</p> : null}
        {thread.tags?.length ? <ul className="flex flex-wrap gap-1.5" aria-label="Topics">{thread.tags.map((t) => <li key={t}><Badge tone="neutral">{t}</Badge></li>)}</ul> : null}
        {status.can_join || status.has_pending_request ? (
          <div><JoinThreadButton size="md" thread={{ id: thread.id, title: thread.title, member_count: thread.member_count, max_members: thread.max_members, requires_approval: status.requires_approval, has_pending_request: status.has_pending_request, is_full: thread.is_full }} /></div>
        ) : (
          <p className="text-sm text-muted" role="status">{thread.is_full ? 'This thread is full.' : !thread.is_open ? 'This thread is closed to new members.' : "You can't join this thread right now."}</p>
        )}
      </div>
    </div>
  )
}

function typingText(names: string[]) {
  if (names.length === 0) return ''
  if (names.length === 1) return `${names[0]} is typing…`
  if (names.length === 2) return `${names[0]} and ${names[1]} are typing…`
  return 'Several people are typing…'
}

function Room({ detail }: { detail: ThreadDetailResponse }) {
  const { thread, user_status: status } = detail
  const me = useCurrentUser()
  const navigate = useNavigate()
  const qc = useQueryClient()
  const role = status.your_role ?? 'member'
  const canModerate = role === 'creator' || role === 'moderator'

  useRoomRealtime(thread.id, true)
  const chat = useRoomChat(thread.id, true)
  const pinned = useRoomPinned(thread.id, true)
  const { send, retry, discard, connected } = useSendRoomMessage(thread.id)
  const typing = useTypingUsers(thread.id)
  useMarkThreadRead(thread.id, chat.messages, chat.isSuccess)

  const [panel, setPanel] = useState<'members' | 'pinned' | 'search' | 'add' | 'notes' | null>(null)
  const [confirmLeave, setConfirmLeave] = useState(false)
  const [replyTo, setReplyTo] = useState<RoomMessage | null>(null)
  const leave = useMutation({
    mutationFn: () => leaveThread(thread.id),
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: threadKeys.all })
      navigate(paths.threads, { replace: true })
    },
  })

  // Stick to the bottom for new messages; keep position when older ones load.
  const scroller = useRef<HTMLDivElement>(null)
  const stick = useRef(true)
  const prevHeight = useRef<number | null>(null)
  const count = chat.messages.length
  const lastMine = chat.messages.at(-1)?.sender_id === me.id
  useLayoutEffect(() => {
    const el = scroller.current
    if (!el) return
    if (prevHeight.current !== null) {
      el.scrollTop = el.scrollHeight - prevHeight.current
      prevHeight.current = null
    } else if (stick.current || lastMine) {
      el.scrollTop = el.scrollHeight
    }
  }, [count, lastMine, typing.length])
  const onScroll = () => {
    const el = scroller.current
    if (el) stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < NEAR_BOTTOM_PX
  }
  const loadEarlier = () => {
    prevHeight.current = scroller.current?.scrollHeight ?? null
    void chat.fetchNextPage()
  }

  const dayOf = (iso: string) => parseServerDate(iso)?.toDateString() ?? ''
  const pinnedCount = pinned.data?.length ?? 0

  return (
    <div className="flex min-h-0 flex-1 flex-col bg-surface md:border-x md:border-line">
      <header className="flex items-center gap-3 border-b border-line px-3 py-2">
        <Button asChild variant="ghost" size="icon"><Link to={paths.threads} aria-label="Back to threads"><ArrowLeft aria-hidden="true" /></Link></Button>
        <UserAvatar name={thread.title} src={thread.avatar} size="md" />
        <div className="grid min-w-0 flex-1">
          <h1 className="truncate font-bold">{thread.title}</h1>
          <p className="truncate text-sm text-muted" aria-live="polite">{typingText(typing) || `${thread.member_count} ${thread.member_count === 1 ? 'member' : 'members'}`}</p>
        </div>
        {pinnedCount > 0 ? <Button variant="ghost" size="sm" onClick={() => setPanel('pinned')} aria-label={`Pinned messages, ${pinnedCount}`}><Pin aria-hidden="true" />{pinnedCount}</Button> : null}
        <DropdownMenu>
          <DropdownMenuTrigger asChild><Button variant="ghost" size="icon" aria-label="Thread options"><MoreVertical aria-hidden="true" /></Button></DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem onSelect={() => setPanel('members')}><Users aria-hidden="true" />Members</DropdownMenuItem>
            <DropdownMenuItem onSelect={() => setPanel('pinned')}><Pin aria-hidden="true" />Pinned messages</DropdownMenuItem>
            <DropdownMenuItem onSelect={() => setPanel('search')}><Search aria-hidden="true" />Search</DropdownMenuItem>
            <DropdownMenuItem onSelect={() => setPanel('notes')}><FileText aria-hidden="true" />Meeting notes</DropdownMenuItem>
            {canModerate ? <DropdownMenuItem onSelect={() => setPanel('add')}><UserPlus aria-hidden="true" />Add people</DropdownMenuItem> : null}
            {status.is_creator ? <DropdownMenuItem asChild><Link to={paths.threadSettings(thread.id)}><Settings aria-hidden="true" />Settings</Link></DropdownMenuItem> : null}
            {!status.is_creator ? <DropdownMenuItem tone="danger" onSelect={() => setConfirmLeave(true)}><LogOut aria-hidden="true" />Leave thread</DropdownMenuItem> : null}
          </DropdownMenuContent>
        </DropdownMenu>
      </header>

      <div ref={scroller} onScroll={onScroll} role="log" aria-label={`Messages in ${thread.title}`} className="min-h-0 flex-1 overflow-y-auto px-3 py-4">
        {chat.isPending ? <div className="grid gap-3" aria-busy="true" aria-label="Loading messages"><Skeleton className="h-12 w-2/3" /><Skeleton className="h-10 w-1/2 justify-self-end" /><Skeleton className="h-10 w-1/3" /></div> : null}
        {chat.isError ? <ErrorState error={chat.error} onRetry={() => void chat.refetch()} compact /> : null}
        {chat.isSuccess ? (
          <>
            {chat.hasNextPage ? <div className="mb-4 flex justify-center"><Button variant="secondary" size="sm" loading={chat.isFetchingNextPage} onClick={loadEarlier}>Load earlier messages</Button></div> : null}
            {count === 0 ? <EmptyState title="No messages yet" description="Start the conversation." /> : (
              <ul className="grid gap-3">
                {chat.messages.map((m, i) => (
                  <Fragment key={m.client_temp_id ?? m.id}>
                    {i === 0 || dayOf(m.sent_at) !== dayOf(chat.messages[i - 1]!.sent_at) ? <li role="separator" className="py-1 text-center text-xs font-semibold text-muted">{formatDate(m.sent_at)}</li> : null}
                    <MessageItem message={m} threadId={thread.id} canModerate={canModerate} onReply={setReplyTo} onRetry={retry} onDiscard={discard} />
                  </Fragment>
                ))}
              </ul>
            )}
          </>
        ) : null}
      </div>

      {!thread.is_open && status.is_creator ? <p className="border-t border-line bg-sunken px-4 py-2 text-center text-sm text-muted">This thread is closed to new members.</p> : null}
      <Composer key={thread.id} threadId={thread.id} connected={connected && chat.isSuccess} replyTo={replyTo} onCancelReply={() => setReplyTo(null)} onSend={(text, attachments, reply) => send(text, attachments, reply)} />

      <MembersDialog open={panel === 'members'} onOpenChange={(o) => setPanel(o ? 'members' : null)} threadId={thread.id} myRole={role} myId={me.id} />
      <PinnedDialog open={panel === 'pinned'} onOpenChange={(o) => setPanel(o ? 'pinned' : null)} threadId={thread.id} />
      <MeetingNotesDialog open={panel === 'notes'} onOpenChange={(o) => setPanel(o ? 'notes' : null)} threadId={thread.id} />
      {canModerate ? <AddPeopleDialog open={panel === 'add'} onOpenChange={(o) => setPanel(o ? 'add' : null)} threadId={thread.id} memberIds={(thread.members ?? []).map((m) => m.id)} /> : null}
      <SearchDialog open={panel === 'search'} onOpenChange={(o) => setPanel(o ? 'search' : null)} threadId={thread.id} />
      <ConfirmDialog
        open={confirmLeave}
        onOpenChange={setConfirmLeave}
        title="Leave this thread?"
        description="You will stop receiving its messages. You can ask to join again later."
        confirmLabel="Leave"
        tone="danger"
        onConfirm={async () => { await leave.mutateAsync() }}
      />
    </div>
  )
}
