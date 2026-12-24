import { useSearchParams } from 'react-router'
import { PageHeader } from '@/components/ui/page-header'
import { ComparisonPanel, EngagementPanel, ExportPanel, HeatmapPanel, ImpactPanel, InsightsPanel, OverviewStats, PostAnalyticsPanel, WeeklySummaryPanel } from '../components/analytics-sections'

/** `/analytics`, or `/analytics?post=<id>` for one post's numbers. */
export function AnalyticsPage() {
  const [params, setParams] = useSearchParams()
  const n = Number(params.get('post'))
  const postId = Number.isInteger(n) && n > 0 ? n : undefined
  return (
    <>
      <PageHeader title="Analytics" description="How you’re doing, and what’s working." />
      {postId !== undefined ? (
        <PostAnalyticsPanel id={postId} onClose={() => setParams({}, { replace: true })} />
      ) : (
        <div className="grid grid-cols-1 gap-6">
          <OverviewStats />
          <WeeklySummaryPanel />
          <HeatmapPanel />
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
            <EngagementPanel />
            <ComparisonPanel />
            <ImpactPanel />
            <InsightsPanel />
          </div>
          <ExportPanel />
        </div>
      )}
    </>
  )
}
