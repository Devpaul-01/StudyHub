import { useSearchParams } from 'react-router'
import { PageHeader } from '@/components/ui/page-header'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { AllBadgesTab, BadgeDetailsDialog, MyBadgesTab, ProgressTab, TopEarnersTab } from '../components/badge-tabs'

const TABS = [
  { id: 'mine', label: 'My badges' },
  { id: 'all', label: 'All badges' },
  { id: 'progress', label: 'In progress' },
  { id: 'top', label: 'Top earners' },
] as const
type TabId = (typeof TABS)[number]['id']

/** `/badges?tab=` and `?badge=<id>` */
export function BadgesPage() {
  const [params, setParams] = useSearchParams()
  const raw = params.get('tab')
  const tab: TabId = TABS.some((t) => t.id === raw) ? (raw as TabId) : 'mine'
  const n = Number(params.get('badge'))
  const badgeId = Number.isInteger(n) && n > 0 ? n : undefined

  const update = (fn: (p: URLSearchParams) => void) =>
    setParams((p) => {
      const next = new URLSearchParams(p)
      fn(next)
      return next
    }, { replace: true })
  const open = (id: number) => update((p) => p.set('badge', String(id)))

  return (
    <>
      <PageHeader title="Badges" description="Recognition for what you’ve done. Feature up to three on your profile." />
      <Tabs value={tab} onValueChange={(v) => update((p) => { p.set('tab', v); p.delete('badge') })}>
        <TabsList aria-label="Badge sections">
          {TABS.map((t) => <TabsTrigger key={t.id} value={t.id}>{t.label}</TabsTrigger>)}
        </TabsList>
        <TabsContent value="mine"><MyBadgesTab onOpen={open} /></TabsContent>
        <TabsContent value="all"><AllBadgesTab onOpen={open} /></TabsContent>
        <TabsContent value="progress"><ProgressTab onOpen={open} /></TabsContent>
        <TabsContent value="top"><TopEarnersTab /></TabsContent>
      </Tabs>
      <BadgeDetailsDialog id={badgeId} onClose={() => update((p) => p.delete('badge'))} />
    </>
  )
}
