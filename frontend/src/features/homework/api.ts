import { api } from '@/core/api'
import { createQueryKeys } from '@/core/query/keys'
import type {
  ActivityItem, Assignment, AssignmentHelpers, AssignmentInput, AssignmentPage, AssignmentQuickAction, Champions, FeedbackInput, FeedPage,
  HelpingList, HelpRequestList, HelpStatus, HelpStreak, HomeworkCharts, HomeworkStats, PulseItem, Submission,
} from './types'

export const homeworkKeys = createQueryKeys('homework')
export const activityKeys = createQueryKeys('activity')

const PAGE_SIZE = 15

export interface AssignmentFilters { status: 'active' | 'completed' | 'all'; sort: 'priority' | 'due_date' | 'created_at'; subject?: string }
export interface FeedFilters { sort: 'urgency' | 'recent' | 'difficulty'; subject?: string; difficulty?: string }

export const getAssignments = (f: AssignmentFilters, cursor: string | undefined, signal?: AbortSignal) =>
  api.get<AssignmentPage>('/student/assignments', { query: { status: f.status, sort: f.sort, subject: f.subject, limit: PAGE_SIZE, cursor }, signal })
export const createAssignment = (body: AssignmentInput) => api.post<{ id: number; title: string; is_shared: boolean }>('/student/assignments', body)
export const updateAssignment = (id: number, body: Partial<Omit<AssignmentInput, 'share_for_help'>> & { status?: Assignment['status'] }) =>
  api.put<{ id: number; status: string }>(`/student/assignments/${id}`, body)
export const deleteAssignment = (id: number) => api.delete<void>(`/student/assignments/${id}`)
export const assignmentAction = (id: number, action: AssignmentQuickAction) => api.post<{ status: string }>(`/student/assignments/${id}/quick-actions`, { action })
export const getAssignmentHelpers = (id: number, signal?: AbortSignal) => api.get<AssignmentHelpers>(`/student/homework/${id}/helpers`, { signal })

export const getFeed = (f: FeedFilters, cursor: string | undefined, signal?: AbortSignal) =>
  api.get<FeedPage>('/student/homework/feed', { query: { sort: f.sort, subject: f.subject, difficulty: f.difficulty, limit: PAGE_SIZE, cursor }, signal })
export const offerHelp = (assignmentId: number) => api.post<{ submission_id: number }>(`/student/homework/${assignmentId}/offer-help`, {})

export const getMyHelpRequests = (status: HelpStatus | 'all', signal?: AbortSignal) => api.get<HelpRequestList>('/student/homework/my-help-requests', { query: { status }, signal })
export const getHelping = (status: HelpStatus | 'all', signal?: AbortSignal) => api.get<HelpingList>('/student/homework/helping', { query: { status }, signal })

export const getSubmission = (id: number, signal?: AbortSignal) => api.get<Submission>(`/student/homework/submission/${id}`, { signal })
export const submitSolution = (id: number, solution_text: string) => api.post<{ status: string }>(`/student/homework/submission/${id}/submit-solution`, { solution_text })
export const giveFeedback = (id: number, body: FeedbackInput) => api.post<void>(`/student/homework/submission/${id}/give-feedback`, body)
export const cancelSubmission = (id: number) => api.delete<void>(`/student/homework/submission/${id}/cancel`)

export const getStats = (signal?: AbortSignal) => api.get<HomeworkStats>('/student/homework/stats', { signal })
export const getCharts = (signal?: AbortSignal) => api.get<HomeworkCharts>('/student/homework/stats/charts', { signal })
export const getStreak = (signal?: AbortSignal) => api.get<HelpStreak>('/student/homework/my-streak', { signal })
export const getChampions = (signal?: AbortSignal) => api.get<Champions>('/student/homework/champions', { signal })

export const getActivityFeed = (signal?: AbortSignal) => api.get<{ activities: ActivityItem[]; total: number }>('/student/activity/feed', { signal })
export const getActivityPulse = (signal?: AbortSignal) => api.get<{ activities: PulseItem[]; total: number }>('/student/activity/pulse', { signal })
