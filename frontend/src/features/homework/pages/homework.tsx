import { useSearchParams } from 'react-router'
import { PageHeader } from '@/components/ui/page-header'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { AssignmentsTab } from '../components/assignments-tab'
import { HelpFeedTab } from '../components/help-feed-tab'
import { HelpingTab, RequestsTab } from '../components/help-lists'
import { InsightsTab } from '../components/insights-tab'
import { SubmissionDialog } from '../components/submission-dialog'

const TABS = [
  { id: 'mine', label: 'My work' },
  { id: 'feed', label: 'Help feed' },
  { id: 'requests', label: 'Help I’ve asked for' },
  { id: 'helping', label: 'Helping' },
  { id: 'insights', label: 'Insights' },
] as const
type TabId = (typeof TABS)[number]['id']
const isTab = (v: string | null): v is TabId => TABS.some((t) => t.id === v)

/** `/homework?tab=` and `?submission=<id>` */
export function HomeworkPage() {
  const [params, setParams] = useSearchParams()
  const raw = params.get('tab')
  const tab: TabId = isTab(raw) ? raw : 'mine'

  return (
    <>
      <PageHeader title="Homework" description="Track what’s due, ask your connections for help and help them back." />
      <Tabs value={tab} onValueChange={(v) => setParams((p) => { const n = new URLSearchParams(p); n.set('tab', v); n.delete('submission'); return n }, { replace: true })}>
        <TabsList aria-label="Homework sections">
          {TABS.map((t) => <TabsTrigger key={t.id} value={t.id}>{t.label}</TabsTrigger>)}
        </TabsList>
        <TabsContent value="mine"><AssignmentsTab /></TabsContent>
        <TabsContent value="feed"><HelpFeedTab /></TabsContent>
        <TabsContent value="requests"><RequestsTab /></TabsContent>
        <TabsContent value="helping"><HelpingTab /></TabsContent>
        <TabsContent value="insights"><InsightsTab /></TabsContent>
      </Tabs>
      <SubmissionDialog />
    </>
  )
}
