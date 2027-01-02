import { HandHelping, Search, UserPlus, Users } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { useSearchParams } from 'react-router'
import { QueryBoundary } from '@/components/feedback/query-boundary'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { EmptyState } from '@/components/ui/empty-state'
import { LoadMore } from '@/components/ui/pagination'
import { PageHeader } from '@/components/ui/page-header'
import { SearchInput } from '@/components/ui/search-input'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { useQuery } from '@tanstack/react-query'
import { connectionListKeys, getBlockedUsers, getOnlineConnections, getSuggestions } from '../api'
import { AskForHelpDialog } from '../components/ask-for-help-dialog'
import { AvailableNow } from '../components/available-now'
import { BlockedCard } from '../components/blocked-card'
import { ConnectionCard } from '../components/connection-card'
import { FindHelpDialog } from '../components/find-help-dialog'
import { PeopleYouCanHelp } from '../components/people-you-can-help'
import { RequestCard } from '../components/request-card'
import { SuggestionCard } from '../components/suggestion-card'
import { useMarkReceivedSeen } from '../hooks/use-connection-actions'
import { useConnectionPages } from '../hooks/use-connection-pages'
import { usePendingRequestCount, useReceivedCounts } from '../hooks/use-pending-request-count'
import type { ConnectionRow, RequestRow } from '../types'

const TABS = ['connections', 'online', 'available', 'requests', 'suggestions', 'blocked'] as const
type Tab = (typeof TABS)[number]
const asTab = (v: string | null): Tab => (TABS.includes(v as Tab) ? (v as Tab) : 'connections')

const grid = 'grid gap-3 sm:grid-cols-2'

export function ConnectionsPage() {
  const [params, setParams] = useSearchParams()
  const tab = asTab(params.get('tab'))
  const pending = usePendingRequestCount() ?? 0
  const [dialog, setDialog] = useState<'ask' | 'find' | null>(null)

  const setTab = (next: string) => setParams(next === 'connections' ? {} : { tab: next }, { replace: true })

  return (
    <>
      <PageHeader
        title="Connections"
        description="The people you study with, and a quick way to get help from them."
        actions={
          <>
            <Button variant="secondary" onClick={() => setDialog('find')}><Search aria-hidden="true" />Find a helper</Button>
            <Button onClick={() => setDialog('ask')}><HandHelping aria-hidden="true" />Ask for help</Button>
          </>
        }
      />

      <Tabs value={tab} onValueChange={setTab}>
        <TabsList aria-label="Connections sections">
          <TabsTrigger value="connections">Connections</TabsTrigger>
          <TabsTrigger value="online">Online now</TabsTrigger>
          <TabsTrigger value="available">Free to study</TabsTrigger>
          <TabsTrigger value="requests">
            Requests
            {pending > 0 ? <Badge tone="primary" aria-label={`${pending} pending`}>{pending}</Badge> : null}
          </TabsTrigger>
          <TabsTrigger value="suggestions">Suggestions</TabsTrigger>
          <TabsTrigger value="blocked">Blocked</TabsTrigger>
        </TabsList>
        <TabsContent value="connections"><ConnectionsTab onSuggestions={() => setTab('suggestions')} /></TabsContent>
        <TabsContent value="online"><OnlineTab /></TabsContent>
        <TabsContent value="available"><AvailableNow /></TabsContent>
        <TabsContent value="requests"><RequestsTab box={params.get('box') === 'sent' ? 'sent' : 'received'} onBox={(box) => setParams({ tab: 'requests', box }, { replace: true })} /></TabsContent>
        <TabsContent value="suggestions"><SuggestionsTab /></TabsContent>
        <TabsContent value="blocked"><BlockedTab /></TabsContent>
      </Tabs>

      <AskForHelpDialog open={dialog === 'ask'} onOpenChange={(o) => setDialog(o ? 'ask' : null)} />
      <FindHelpDialog open={dialog === 'find'} onOpenChange={(o) => setDialog(o ? 'find' : null)} />
    </>
  )
}

function ConnectionsTab({ onSuggestions }: { onSuggestions: () => void }) {
  const query = useConnectionPages<ConnectionRow>('accepted')
  const [term, setTerm] = useState('')
  const needle = term.trim().toLowerCase()
  const matches = (row: ConnectionRow) =>
    !needle || [row.user.name, row.user.username, row.user.department].some((v) => v?.toLowerCase().includes(needle))

  return (
    <div className="grid gap-4">
      <SearchInput value={term} onValueChange={setTerm} placeholder="Search your connections" aria-label="Search your connections" className="max-w-sm" />
      <QueryBoundary
        query={query}
        isEmpty={(rows) => rows.length === 0}
        empty={
          <EmptyState
            icon={Users}
            title="No connections yet"
            description="Connect with classmates to message them, study together and ask for help."
            action={<Button onClick={onSuggestions}><UserPlus aria-hidden="true" />See suggestions</Button>}
          />
        }
      >
        {(rows) => {
          const shown = rows.filter(matches)
          return (
            <>
              {shown.length === 0 ? (
                <EmptyState title="No matches" description={query.hasNextPage ? 'None of the connections loaded so far match. Load more to keep looking.' : `Nobody matches "${term}".`} />
              ) : (
                <ul className={grid}>
                  {shown.map((row) => <li key={row.id}><ConnectionCard row={row} /></li>)}
                </ul>
              )}
              <LoadMore hasMore={!!query.hasNextPage} loading={query.isFetchingNextPage} onLoadMore={() => void query.fetchNextPage()} />
            </>
          )
        }}
      </QueryBoundary>
    </div>
  )
}

function RequestsTab({ box, onBox }: { box: 'received' | 'sent'; onBox: (box: 'received' | 'sent') => void }) {
  const query = useConnectionPages<RequestRow>(box)
  const unseen = useReceivedCounts().data?.unseen ?? 0
  const markSeen = useMarkReceivedSeen()
  const marked = useRef(false)

  // Showing the received list is what "seen" means, so tell the server once it has loaded. The badge
  // counts every request still waiting, so it stays until you accept or decline.
  useEffect(() => {
    if (box === 'received' && query.isSuccess && unseen > 0 && !marked.current) {
      marked.current = true
      markSeen.mutate()
    }
    if (unseen === 0) marked.current = false
  }, [box, query.isSuccess, unseen, markSeen])

  return (
    <div className="grid gap-4">
      <div role="group" aria-label="Request direction" className="flex gap-2">
        <Button size="sm" variant={box === 'received' ? 'primary' : 'secondary'} aria-pressed={box === 'received'} onClick={() => onBox('received')}>Received</Button>
        <Button size="sm" variant={box === 'sent' ? 'primary' : 'secondary'} aria-pressed={box === 'sent'} onClick={() => onBox('sent')}>Sent</Button>
      </div>
      <QueryBoundary
        query={query}
        isEmpty={(rows) => rows.length === 0}
        empty={<EmptyState icon={UserPlus} title={box === 'received' ? 'No requests waiting' : 'No pending requests'} description={box === 'received' ? 'When someone asks to connect, you will see it here.' : 'Requests you send show up here until they answer.'} />}
      >
        {(rows) => (
          <>
            <ul className={grid}>
              {rows.map((row) => <li key={row.request_id}><RequestCard row={row} box={box} /></li>)}
            </ul>
            <LoadMore hasMore={!!query.hasNextPage} loading={query.isFetchingNextPage} onLoadMore={() => void query.fetchNextPage()} />
          </>
        )}
      </QueryBoundary>
    </div>
  )
}

function OnlineTab() {
  const query = useQuery({ queryKey: connectionListKeys.online(), queryFn: ({ signal }) => getOnlineConnections(signal), staleTime: 30_000 })
  return (
    <QueryBoundary
      query={query}
      isEmpty={(rows) => rows.length === 0}
      empty={<EmptyState icon={Users} title="Nobody is online right now" description="Connections who were active in the last 30 minutes show up here." />}
    >
      {(rows) => <ul className={grid}>{rows.map((row) => <li key={row.id}><ConnectionCard row={row} /></li>)}</ul>}
    </QueryBoundary>
  )
}

function SuggestionsTab() {
  const query = useQuery({ queryKey: connectionListKeys.suggestions(), queryFn: ({ signal }) => getSuggestions(signal), staleTime: 5 * 60_000 })
  return (
    <QueryBoundary
      query={query}
    >
      {(d) => (
        <div className="grid gap-6">
          {d.study_partners.length + d.mentors.length === 0 ? (
            <EmptyState icon={Users} title="No suggestions right now" description="Add your subjects and study style in Settings and we'll find people who fit." />
          ) : null}
          {d.study_partners.length > 0 ? (
            <section aria-labelledby="sugg-partners" className="grid gap-3">
              <h2 id="sugg-partners" className="font-title text-xl">Study partners</h2>
              <ul className={grid}>{d.study_partners.map((e) => <li key={e.user.id}><SuggestionCard entry={e} /></li>)}</ul>
            </section>
          ) : null}
          {d.mentors.length > 0 ? (
            <section aria-labelledby="sugg-mentors" className="grid gap-3">
              <h2 id="sugg-mentors" className="font-title text-xl">Mentors</h2>
              <ul className={grid}>{d.mentors.map((e) => <li key={e.user.id}><SuggestionCard entry={e} /></li>)}</ul>
            </section>
          ) : null}
          <PeopleYouCanHelp />
        </div>
      )}
    </QueryBoundary>
  )
}

function BlockedTab() {
  const query = useQuery({ queryKey: connectionListKeys.blocked(), queryFn: ({ signal }) => getBlockedUsers(signal), staleTime: 60_000 })
  return (
    <QueryBoundary
      query={query}
      isEmpty={(rows) => rows.length === 0}
      empty={<EmptyState title="Nobody is blocked" description="People you block can't message you or send requests. They will appear here." />}
    >
      {(rows) => <ul className={grid}>{rows.map((u) => <li key={u.id}><BlockedCard user={u} /></li>)}</ul>}
    </QueryBoundary>
  )
}
