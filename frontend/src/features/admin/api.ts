import { api } from '@/core/api'

export interface Health {
  database: { connected: boolean }
  redis: { connected: boolean; configured?: boolean; latency_ms?: number }
  email_configured: boolean
  rate_limiter_storage: string
  environment: string
}
export interface SchedulerStatus {
  instance_runs_scheduler: boolean
  jobs?: { id: string; name?: string; last_run?: { status: string; finished_at: string } | null }[]
}
export interface Providers {
  configured: boolean
  cooling_down?: boolean
  state_source: string
  text_model?: string
  vision_model?: string
  supports_vision?: boolean
}
export interface Report {
  id: number
  type: 'post' | 'message'
  reason: string
  description?: string | null
  status: string
  reported_at?: string | null
  reporter?: { name: string } | null
  reviewer?: { name: string } | null
  action_taken?: string | null
  review_notes?: string | null
  content_preview?: { title?: string; excerpt?: string; body?: string; removed?: boolean } | null
}
export interface ReportPage {
  reports: Report[]
  pagination: { pages: number; total: number }
}
export interface Resolution {
  action_taken: string
  review_notes: string
  severity?: string
}

export const adminApi = {
  health: () => api.get<Health>('/admin/health'),
  scheduler: () => api.get<SchedulerStatus>('/admin/scheduler'),
  providers: () => api.get<Providers>('/admin/ai-providers'),
  reconcile: () =>
    api.post<{ counters_checked: number; drifts_found: number; corrected_count: number }>('/admin/reconciliation/run'),
  snapshot: (type: string) => api.post<{ snapshot_created: boolean; created: number; total_ranked: number }>('/student/leaderboard/snapshot', { type }),
  reports: (status: string, type: string, page: number) =>
    api.get<ReportPage>('/admin/moderation/reports', { query: { status, type, page } }),
  resolve: (report: Report, body: Resolution) => api.post(`/admin/moderation/reports/${report.type}/${report.id}/resolve`, body),
}
