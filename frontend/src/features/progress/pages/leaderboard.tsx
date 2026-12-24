import { Trophy } from 'lucide-react'
import { useSearchParams } from 'react-router'
import { Button } from '@/components/ui/button'
import { EmptyState } from '@/components/ui/empty-state'
import { ErrorState } from '@/components/ui/error-state'
import { PageHeader } from '@/components/ui/page-header'
import { Select } from '@/components/ui/select'
import { Skeleton } from '@/components/ui/skeleton'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { LeaderboardTable } from '../components/leaderboard-table'
import { BreakdownPanel, NearbyPanel, PositionCard, RisingPanel, StatsStrip } from '../components/leaderboard-sections'
import { useBoard, useConnectionsBoard, useFilters } from '../hooks/use-progress'
import type { Period, Scope } from '../types'

const SCOPES: { id: Scope; label: string }[] = [
  { id: 'global', label: 'Everyone' },
  { id: 'department', label: 'My department' },
  { id: 'connections', label: 'Connections' },
  { id: 'score', label: 'My score' },
]
const PERIODS: Period[] = ['daily', 'weekly', 'monthly', 'all_time']
const ALL = 'all'

const isScope = (v: string | null): v is Scope => SCOPES.some((s) => s.id === v)
const isPeriod = (v: string | null): v is Period => PERIODS.includes(v as Period)

/** `/leaderboard?scope=&period=&department=` */
export function LeaderboardPage() {
  const [params, setParams] = useSearchParams()
  const scope: Scope = isScope(params.get('scope')) ? (params.get('scope') as Scope) : 'global'
  const period: Period = isPeriod(params.get('period')) ? (params.get('period') as Period) : 'all_time'
  const department = params.get('department') || undefined
  const filters = useFilters()

  const set = (patch: Record<string, string | undefined>) =>
    setParams((p) => {
      const n = new URLSearchParams(p)
      for (const [k, v] of Object.entries(patch)) {
        if (v) n.set(k, v)
        else n.delete(k)
      }
      return n
    }, { replace: true })

  const periodOptions = (filters.data?.periods ?? PERIODS.map((k) => ({ key: k, label: k, description: '' }))).map((p) => ({ value: p.key, label: p.label }))
  const showDepartmentFilter = scope === 'global'

  return (
    <>
      <PageHeader title="Leaderboard" description="Reputation earned by helping, posting and showing up." />
      <div className="grid grid-cols-1 gap-6">
        <StatsStrip />
        <Tabs value={scope} onValueChange={(v) => set({ scope: v === 'global' ? undefined : v })}>
          <TabsList aria-label="Leaderboard scope">
            {SCOPES.map((s) => <TabsTrigger key={s.id} value={s.id}>{s.label}</TabsTrigger>)}
          </TabsList>
          <div className="mb-4 flex flex-wrap gap-3">
            <Select aria-label="Period" value={period} onValueChange={(v) => set({ period: v === 'all_time' ? undefined : v })} options={periodOptions} />
            {showDepartmentFilter ? (
              <Select
                aria-label="Department"
                value={department ?? ALL}
                onValueChange={(v) => set({ department: v === ALL ? undefined : v })}
                options={[{ value: ALL, label: 'All departments' }, ...(filters.data?.departments ?? []).map((d) => ({ value: d, label: d }))]}
              />
            ) : null}
          </div>

          <TabsContent value="global"><Board scope="global" period={period} department={department} /></TabsContent>
          <TabsContent value="department"><Board scope="department" period={period} /></TabsContent>
          <TabsContent value="connections"><ConnectionsBoard period={period} /></TabsContent>
          <TabsContent value="score">
            <div className="grid grid-cols-1 gap-6">
              <PositionCard period={period === 'all_time' ? 'weekly' : period} />
              <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
                <NearbyPanel period={period === 'all_time' ? 'weekly' : period} />
                <RisingPanel />
              </div>
              <BreakdownPanel period={period === 'all_time' ? 'weekly' : period} />
            </div>
          </TabsContent>
        </Tabs>
      </div>
    </>
  )
}

function Board({ scope, period, department }: { scope: 'global' | 'department'; period: Period; department?: string }) {
  const q = useBoard(scope, { period, department })
  if (q.isPending) return <div className="grid grid-cols-1 gap-2" aria-busy="true" aria-label="Loading leaderboard">{[0, 1, 2, 3].map((i) => <Skeleton key={i} className="h-12" />)}</div>
  if (q.isError) return <ErrorState error={q.error} onRetry={() => void q.refetch()} />
  if (q.entries.length === 0) return <EmptyState icon={Trophy} title="No one on the board yet" description="Earn reputation by helping others and sharing what you know." />
  const title = scope === 'department' && q.department ? `${q.department} leaderboard` : 'Leaderboard'
  return (
    <div className="grid grid-cols-1 gap-3">
      {q.yourPosition ? (
        <p className="text-sm text-muted">You are <strong className="text-fg">#{q.yourPosition.rank}</strong> of {q.yourPosition.total_users} with {q.yourPosition.score} points.</p>
      ) : null}
      <LeaderboardTable entries={q.entries} caption={title} showChange={period === 'all_time' && !department && scope === 'global'} />
      {q.hasNextPage ? <div className="flex justify-center"><Button variant="secondary" loading={q.isFetchingNextPage} onClick={() => void q.fetchNextPage()}>Load more</Button></div> : null}
    </div>
  )
}

function ConnectionsBoard({ period }: { period: Period }) {
  const q = useConnectionsBoard(period)
  if (q.isPending) return <Skeleton className="h-40" />
  if (q.isError) return <ErrorState error={q.error} onRetry={() => void q.refetch()} />
  if (q.data.leaderboard.length <= 1) return <EmptyState icon={Trophy} title="Connect with classmates to compare" description="Your board shows you and the people you’re connected with." />
  return (
    <div className="grid grid-cols-1 gap-3">
      {q.data.your_rank ? <p className="text-sm text-muted">You are <strong className="text-fg">#{q.data.your_rank}</strong> among {q.data.total_friends} connections.</p> : null}
      <LeaderboardTable entries={q.data.leaderboard} caption="Leaderboard of you and your connections" />
    </div>
  )
}
