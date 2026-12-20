import { api } from '@/core/api'
import { createQueryKeys } from '@/core/query/keys'
import type * as T from './types'

export const leaderboardKeys = createQueryKeys('leaderboard')
export const badgeKeys = createQueryKeys('badges')
export const reputationKeys = createQueryKeys('reputation')
export const analyticsKeys = createQueryKeys('analytics')

const LB = '/student/leaderboard'
const PAGE_SIZE = 20

export interface BoardFilters { period: T.Period; department?: string }

export const getGlobalBoard = (f: BoardFilters, page: number, signal?: AbortSignal) =>
  api.get<T.LeaderboardPage>(`${LB}/global`, { query: { period: f.period, department: f.department, page, limit: PAGE_SIZE }, signal })
export const getDepartmentBoard = (f: BoardFilters, page: number, signal?: AbortSignal) =>
  api.get<T.LeaderboardPage>(`${LB}/department`, { query: { period: f.period, department: f.department, page, limit: PAGE_SIZE }, signal })
export const getConnectionsBoard = (period: T.Period, signal?: AbortSignal) => api.get<T.ConnectionsBoard>(`${LB}/connections`, { query: { period }, signal })
export const getFilters = (signal?: AbortSignal) => api.get<T.LeaderboardFilters>(`${LB}/filters`, { signal })
export const getBoardStats = (signal?: AbortSignal) => api.get<T.LeaderboardStats>(`${LB}/stats`, { signal })
export const getMyRank = (period: T.Period, signal?: AbortSignal) => api.get<T.MyRank>(`${LB}/me`, { query: { period }, signal })
export const getNearby = (period: T.Period, signal?: AbortSignal) => api.get<T.Nearby>(`${LB}/nearby`, { query: { period }, signal })
export const getRising = (signal?: AbortSignal) => api.get<T.RisingStars>(`${LB}/rising`, { query: { limit: 5 }, signal })
export const getRankHistory = (signal?: AbortSignal) => api.get<T.RankHistory>(`${LB}/rank-history`, { query: { weeks: 8 }, signal })
export const getBreakdown = (period: T.Period, signal?: AbortSignal) => api.get<T.ScoreBreakdown>(`${LB}/breakdown`, { query: { period }, signal })

const BG = '/student/badges'
export const getMyBadges = (signal?: AbortSignal) => api.get<T.MyBadges>(`${BG}/my-badges`, { signal })
export const getBadgeCatalog = (signal?: AbortSignal) => api.get<T.BadgeCatalog>(`${BG}/available`, { signal })
export const getBadgeProgress = (signal?: AbortSignal) => api.get<T.BadgeProgress>(`${BG}/progress`, { signal })
export const getTopEarners = (signal?: AbortSignal) => api.get<T.TopEarner[]>(`${BG}/top-earners`, { signal })
export const getBadgeDetails = (id: number, signal?: AbortSignal) => api.get<T.BadgeDetails>(`${BG}/${id}/details`, { signal })
/** Sets the state explicitly, so a double tap or retry cannot flip it back. */
export const setBadgeFeatured = (id: number, featured: boolean) => api.post<{ is_featured: boolean }>(`${BG}/feature/${id}`, { featured })
export const checkAllBadges = () => api.post<T.NewBadges | undefined>(`${BG}/check-all`, {})

const RP = '/student/reputation'
export const getMyReputation = (signal?: AbortSignal) => api.get<T.MyReputation>(`${RP}/me`, { signal })
export const getLevels = (signal?: AbortSignal) => api.get<T.ReputationLevels>(`${RP}/levels`, { signal })
export const getReputationHistory = (page: number, signal?: AbortSignal) => api.get<T.ReputationHistory>(`${RP}/history`, { query: { page, per_page: 15 }, signal })

const AN = '/student/analytics'
export const getOverview = (signal?: AbortSignal) => api.get<T.AnalyticsOverview>(`${AN}/overview`, { signal })
export const getEngagement = (signal?: AbortSignal) => api.get<T.Engagement>(`${AN}/engagement`, { signal })
export const getHeatmap = (signal?: AbortSignal) => api.get<T.Heatmap>(`${AN}/activity-heatmap`, { signal })
export const getComparison = (signal?: AbortSignal) => api.get<T.Comparison>(`${AN}/comparison`, { signal })
export const getImpact = (signal?: AbortSignal) => api.get<T.Impact>(`${AN}/impact`, { signal })
export const getInsights = (signal?: AbortSignal) => api.get<T.Insights>(`${AN}/insights`, { signal })
export const getWeeklySummary = (signal?: AbortSignal) => api.get<T.WeeklySummary>(`${AN}/weekly-summary`, { signal })
export const getPostAnalytics = (id: number, signal?: AbortSignal) => api.get<T.PostAnalytics>(`${AN}/post/${id}`, { signal })
export const getExport = (type: T.ExportType) => api.get<T.ExportData>(`${AN}/export`, { query: { type } })
