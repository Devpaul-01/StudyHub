import { Link, useSearchParams } from 'react-router'
import { Activity } from 'lucide-react'
import { UserAvatar } from '@/components/ui/avatar'
import { EmptyState } from '@/components/ui/empty-state'
import { ErrorState } from '@/components/ui/error-state'
import { PageHeader } from '@/components/ui/page-header'
import { Skeleton } from '@/components/ui/skeleton'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { describeActivity } from '../activity'
import { useActivityFeed, useActivityPulse } from '../hooks/use-activity'

const TABS = [{ id: 'connections', label: 'Connections' }, { id: 'pulse', label: 'Campus pulse' }] as const
type TabId = (typeof TABS)[number]['id']

/** `/activity?tab=` */
export function ActivityPage() {
  const [params, setParams] = useSearchParams()
  const raw = params.get('tab')
  const tab: TabId = TABS.some((t) => t.id === raw) ? (raw as TabId) : 'connections'
  return (
    <>
      <PageHeader title="Activity" description="What your connections and the wider campus are up to right now." />
      <Tabs value={tab} onValueChange={(v) => setParams({ tab: v }, { replace: true })}>
        <TabsList aria-label="Activity sections">
          {TABS.map((t) => <TabsTrigger key={t.id} value={t.id}>{t.label}</TabsTrigger>)}
        </TabsList>
        <TabsContent value="connections"><ConnectionsFeed /></TabsContent>
        <TabsContent value="pulse"><PulseFeed /></TabsContent>
      </Tabs>
    </>
  )
}

function Row({ lead, text, to, when }: { lead: React.ReactNode; text: string; to?: string; when: string }) {
  return (
    <li className="flex items-start gap-3 py-3 first:pt-0 last:pb-0">
      {lead}
      <div className="min-w-0 flex-1">
        <p className="text-sm">{to ? <Link to={to} className="hover:underline underline-offset-4">{text}</Link> : text}</p>
        <p className="text-xs text-muted">{when}</p>
      </div>
    </li>
  )
}

const Loading = () => <div className="grid grid-cols-1 gap-3" aria-busy="true" aria-label="Loading activity"><Skeleton className="h-12" /><Skeleton className="h-12" /><Skeleton className="h-12" /></div>

function ConnectionsFeed() {
  const q = useActivityFeed()
  if (q.isPending) return <Loading />
  if (q.isError) return <ErrorState error={q.error} onRetry={() => void q.refetch()} />
  if (q.data.length === 0) return <EmptyState icon={Activity} title="Quiet for now" description="Activity from your connections in the last two hours shows up here." />
  return (
    <ul className="divide-y divide-line">
      {q.data.map((a) => {
        const d = describeActivity(a.type, a.data)
        return <Row key={a.id} lead={<UserAvatar name={a.user.name} src={a.user.avatar} size="sm" />} text={`${a.user.name} ${d.text}`} to={d.to} when={a.time_ago} />
      })}
    </ul>
  )
}

function PulseFeed() {
  const q = useActivityPulse()
  if (q.isPending) return <Loading />
  if (q.isError) return <ErrorState error={q.error} onRetry={() => void q.refetch()} />
  if (q.data.length === 0) return <EmptyState icon={Activity} title="Nothing in the last 30 minutes" description="Campus-wide activity appears here without names." />
  return (
    <ul className="divide-y divide-line">
      {q.data.map((a) => {
        const d = describeActivity(a.type, a.data ?? { subject: a.subject })
        const who = a.name ?? 'Someone'
        const where = a.subject ?? a.department
        return <Row key={a.id} lead={<span className="inline-flex size-8 items-center justify-center rounded-full bg-sunken text-muted" aria-hidden="true"><Activity className="size-4" /></span>} text={`${who} ${d.text}${where && !d.text.includes(where) ? ` · ${where}` : ''}`} to={d.to} when={a.time_ago} />
      })}
    </ul>
  )
}

