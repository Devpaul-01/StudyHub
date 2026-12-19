import { Check, MessagesSquare, Plus, X } from 'lucide-react'
import { Link, useSearchParams } from 'react-router'
import { paths } from '@/app/paths'
import { QueryBoundary } from '@/components/feedback/query-boundary'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { EmptyState } from '@/components/ui/empty-state'
import { LoadMore } from '@/components/ui/pagination'
import { PageHeader } from '@/components/ui/page-header'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { UserAvatar } from '@/components/ui/avatar'
import { formatRelativeTime } from '@/lib/format'
import { JoinThreadButton } from '../components/join-thread-button'
import { ThreadCard } from '../components/thread-card'
import { useAcceptInvite, useApproveRequest, useCancelJoinRequest, useDeclineInvite, useRejectRequest } from '../hooks/use-thread-actions'
import { useMyThreads, useOpenThreads, usePendingRequests, usePopularThreads, useRecommendedThreads, useSentRequests, useThreadInvites } from '../hooks/use-thread-lists'

const TABS = ['mine', 'discover', 'invites', 'requests'] as const
type Tab = (typeof TABS)[number]
const asTab = (v: string | null): Tab => (TABS.includes(v as Tab) ? (v as Tab) : 'mine')
const grid = 'grid gap-3 sm:grid-cols-2'

export function ThreadsPage() {
  const [params, setParams] = useSearchParams()
  const tab = asTab(params.get('tab'))
  const invites = useThreadInvites()
  const pending = usePendingRequests()
  const inviteCount = invites.data?.length ?? 0
  const pendingCount = pending.data?.length ?? 0

  return (
    <>
      <PageHeader
        title="Study threads"
        description="Group chats for a subject, a class or a project."
        actions={<Button asChild><Link to={paths.newThread}><Plus aria-hidden="true" />New thread</Link></Button>}
      />
      <Tabs value={tab} onValueChange={(next) => setParams(next === 'mine' ? {} : { tab: next }, { replace: true })}>
        <TabsList aria-label="Thread sections">
          <TabsTrigger value="mine">My threads</TabsTrigger>
          <TabsTrigger value="discover">Discover</TabsTrigger>
          <TabsTrigger value="invites">
            Invites{inviteCount > 0 ? <Badge tone="primary" aria-label={`${inviteCount} pending`}>{inviteCount}</Badge> : null}
          </TabsTrigger>
          <TabsTrigger value="requests">
            Requests{pendingCount > 0 ? <Badge tone="primary" aria-label={`${pendingCount} to review`}>{pendingCount}</Badge> : null}
          </TabsTrigger>
        </TabsList>
        <TabsContent value="mine"><MineTab onDiscover={() => setParams({ tab: 'discover' }, { replace: true })} /></TabsContent>
        <TabsContent value="discover"><DiscoverTab /></TabsContent>
        <TabsContent value="invites"><InvitesTab /></TabsContent>
        <TabsContent value="requests"><RequestsTab /></TabsContent>
      </Tabs>
    </>
  )
}

function MineTab({ onDiscover }: { onDiscover: () => void }) {
  const query = useMyThreads()
  return (
    <QueryBoundary
      query={query}
      isEmpty={(rows) => rows.length === 0}
      empty={
        <EmptyState
          icon={MessagesSquare}
          title="You're not in any threads yet"
          description="Join a study group, or start one for your class."
          action={<Button onClick={onDiscover}>Discover threads</Button>}
        />
      }
    >
      {(rows) => (
        <ul className={grid}>
          {rows.map((t) => (
            <li key={t.id}>
              <ThreadCard
                thread={t}
                aside={t.unread_count > 0 ? <Badge tone="primary" aria-label={`${t.unread_count} unread`}>{t.unread_count > 99 ? '99+' : t.unread_count}</Badge> : t.is_creator ? <Badge tone="neutral">Owner</Badge> : null}
              >
                {t.last_message ? (
                  <p className="truncate text-sm text-muted">
                    <span className="font-semibold">{t.last_message.sender}:</span> {t.last_message.text}
                    <span className="ml-2 text-xs">{formatRelativeTime(t.last_message.sent_at)}</span>
                  </p>
                ) : <p className="text-sm text-muted">No messages yet</p>}
              </ThreadCard>
            </li>
          ))}
        </ul>
      )}
    </QueryBoundary>
  )
}

function DiscoverTab() {
  const recommended = useRecommendedThreads()
  const open = useOpenThreads()
  const popular = usePopularThreads()
  return (
    <div className="grid gap-8">
      <section aria-labelledby="th-rec" className="grid gap-3">
        <h2 id="th-rec" className="font-title text-xl">Recommended for you</h2>
        <QueryBoundary query={recommended} isEmpty={(r) => r.length === 0} empty={<EmptyState title="No recommendations yet" description="Add your subjects to your profile to get suggestions." />}>
          {(rows) => <ul className={grid}>{rows.map((t) => <li key={t.id}><ThreadCard thread={t} actions={<JoinThreadButton thread={t} />} /></li>)}</ul>}
        </QueryBoundary>
      </section>
      <section aria-labelledby="th-open" className="grid gap-3">
        <h2 id="th-open" className="font-title text-xl">Open threads</h2>
        <QueryBoundary query={open} isEmpty={(r) => r.length === 0} empty={<EmptyState title="No open threads" description="Be the first: start one." />}>
          {(rows) => (
            <>
              <ul className={grid}>{rows.map((t) => <li key={t.id}><ThreadCard thread={t} actions={<JoinThreadButton thread={t} />} /></li>)}</ul>
              <LoadMore hasMore={!!open.hasNextPage} loading={open.isFetchingNextPage} onLoadMore={() => void open.fetchNextPage()} />
            </>
          )}
        </QueryBoundary>
      </section>
      <section aria-labelledby="th-pop" className="grid gap-3">
        <h2 id="th-pop" className="font-title text-xl">Popular in other departments</h2>
        <QueryBoundary query={popular} isEmpty={(r) => r.length === 0} empty={<EmptyState title="Nothing popular right now" />}>
          {(rows) => <ul className={grid}>{rows.map((t) => <li key={t.id}><ThreadCard thread={{ ...t, trending: t.popularity_metrics?.is_trending }} actions={<JoinThreadButton thread={t} />} /></li>)}</ul>}
        </QueryBoundary>
      </section>
    </div>
  )
}

function InvitesTab() {
  const query = useThreadInvites()
  const accept = useAcceptInvite()
  const decline = useDeclineInvite()
  return (
    <QueryBoundary query={query} isEmpty={(r) => r.length === 0} empty={<EmptyState title="No invites" description="When someone invites you to a thread, it shows up here." />}>
      {(rows) => (
        <ul className={grid}>
          {rows.map((i) => (
            <li key={i.invite_id}>
              <ThreadCard
                thread={i.thread}
                actions={
                  <>
                    <Button size="sm" loading={accept.isPending && accept.variables === i.invite_id} disabled={accept.isPending || decline.isPending} onClick={() => accept.mutate(i.invite_id)}><Check aria-hidden="true" />Accept</Button>
                    <Button size="sm" variant="secondary" disabled={accept.isPending || decline.isPending} onClick={() => decline.mutate(i.invite_id)}><X aria-hidden="true" />Decline</Button>
                  </>
                }
              >
                <p className="text-sm text-muted">
                  {i.invited_by ? <>Invited by <span className="font-semibold">{i.invited_by.name}</span></> : 'Invited'}
                  {i.invited_at ? ` · ${formatRelativeTime(i.invited_at)}` : ''}
                </p>
                {i.message ? <blockquote className="border-l-2 border-line pl-3 text-sm break-words">{i.message}</blockquote> : null}
              </ThreadCard>
            </li>
          ))}
        </ul>
      )}
    </QueryBoundary>
  )
}

function RequestsTab() {
  const pending = usePendingRequests()
  const sent = useSentRequests()
  const approve = useApproveRequest()
  const reject = useRejectRequest()
  const cancel = useCancelJoinRequest()
  return (
    <div className="grid gap-8">
      <section aria-labelledby="rq-pending" className="grid gap-3">
        <h2 id="rq-pending" className="font-title text-xl">Waiting for your approval</h2>
        <QueryBoundary query={pending} isEmpty={(r) => r.length === 0} empty={<EmptyState title="Nothing to review" description="Requests to join threads you own or moderate appear here." />}>
          {(rows) => (
            <ul className="grid gap-3">
              {rows.map((r) => (
                <li key={r.request_id} className="flex flex-wrap items-center gap-3 rounded-lg border border-line bg-surface p-3">
                  <UserAvatar name={r.requester.name} src={r.requester.avatar} size="md" />
                  <div className="grid min-w-0 flex-1 gap-0.5">
                    <Link to={paths.profile(r.requester.username)} className="truncate font-bold hover:underline">{r.requester.name}</Link>
                    <p className="text-sm text-muted">wants to join <Link to={paths.thread(r.thread.id)} className="font-semibold hover:underline">{r.thread.title}</Link> ({r.thread.member_count}/{r.thread.max_members})</p>
                    {r.message ? <p className="text-sm break-words">"{r.message}"</p> : null}
                  </div>
                  <Button size="sm" disabled={approve.isPending || reject.isPending} onClick={() => approve.mutate({ threadId: r.thread.id, requestId: r.request_id })}><Check aria-hidden="true" />Approve</Button>
                  <Button size="sm" variant="secondary" disabled={approve.isPending || reject.isPending} onClick={() => reject.mutate({ threadId: r.thread.id, requestId: r.request_id })}><X aria-hidden="true" />Decline</Button>
                </li>
              ))}
            </ul>
          )}
        </QueryBoundary>
      </section>
      <section aria-labelledby="rq-sent" className="grid gap-3">
        <h2 id="rq-sent" className="font-title text-xl">Requests you sent</h2>
        <QueryBoundary query={sent} isEmpty={(r) => r.length === 0} empty={<EmptyState title="No pending requests" />}>
          {(rows) => (
            <ul className="grid gap-3">
              {rows.map((r) => (
                <li key={r.request_id} className="flex flex-wrap items-center gap-3 rounded-lg border border-line bg-surface p-3">
                  <div className="grid min-w-0 flex-1 gap-0.5">
                    <Link to={paths.thread(r.thread.id)} className="truncate font-bold hover:underline">{r.thread.title}</Link>
                    <p className="text-sm text-muted">{r.thread.member_count}/{r.thread.max_members} members{r.requested_at ? ` · sent ${formatRelativeTime(r.requested_at)}` : ''}</p>
                  </div>
                  <Button size="sm" variant="secondary" loading={cancel.isPending && cancel.variables === r.request_id} onClick={() => cancel.mutate(r.request_id)}>Cancel request</Button>
                </li>
              ))}
            </ul>
          )}
        </QueryBoundary>
      </section>
    </div>
  )
}
