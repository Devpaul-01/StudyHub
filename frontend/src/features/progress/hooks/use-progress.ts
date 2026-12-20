import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import * as a from '../api'
import { analyticsKeys, badgeKeys, leaderboardKeys, reputationKeys, type BoardFilters } from '../api'
import type { ExportType, Period } from '../types'

const q = <T,>(key: readonly unknown[], fn: (signal: AbortSignal) => Promise<T>, enabled = true) => ({ queryKey: key, queryFn: ({ signal }: { signal: AbortSignal }) => fn(signal), enabled })

// ---- leaderboard ----
export const useFilters = () => useQuery({ ...q(leaderboardKeys.sub('filters'), a.getFilters), staleTime: 10 * 60_000 })
export const useBoardStats = () => useQuery(q(leaderboardKeys.sub('stats'), a.getBoardStats))
export const useMyRank = (period: Period) => useQuery(q(leaderboardKeys.sub('me', period), (s) => a.getMyRank(period, s)))
export const useNearby = (period: Period) => useQuery(q(leaderboardKeys.sub('nearby', period), (s) => a.getNearby(period, s)))
export const useRising = () => useQuery(q(leaderboardKeys.sub('rising'), a.getRising))
export const useRankHistory = () => useQuery(q(leaderboardKeys.sub('rank-history'), a.getRankHistory))
export const useBreakdown = (period: Period) => useQuery(q(leaderboardKeys.sub('breakdown', period), (s) => a.getBreakdown(period, s)))
export const useConnectionsBoard = (period: Period) => useQuery(q(leaderboardKeys.sub('connections', period), (s) => a.getConnectionsBoard(period, s)))

/** Global and department boards are paged by `page`; "Load more" appends the next page. */
export function useBoard(scope: 'global' | 'department', f: BoardFilters) {
  const query = useInfiniteQuery({
    queryKey: leaderboardKeys.list({ scope, ...f }),
    initialPageParam: 1,
    queryFn: ({ pageParam, signal }) => (scope === 'global' ? a.getGlobalBoard(f, pageParam, signal) : a.getDepartmentBoard(f, pageParam, signal)),
    getNextPageParam: (last) => (last.pagination.has_more ? last.pagination.page + 1 : undefined),
  })
  const pages = query.data?.pages ?? []
  return { ...query, entries: pages.flatMap((p) => p.leaderboard), yourPosition: pages[0]?.your_position ?? null, department: pages[0]?.department, total: pages[0]?.pagination.total ?? 0 }
}

// ---- badges ----
export const useMyBadges = () => useQuery(q(badgeKeys.sub('mine'), a.getMyBadges))
export const useBadgeCatalog = () => useQuery(q(badgeKeys.sub('catalog'), a.getBadgeCatalog))
export const useBadgeProgress = () => useQuery(q(badgeKeys.sub('progress'), a.getBadgeProgress))
export const useTopEarners = () => useQuery(q(badgeKeys.sub('top'), a.getTopEarners))
export const useBadgeDetails = (id: number | undefined) => useQuery(q(badgeKeys.detail(id ?? 0), (s) => a.getBadgeDetails(id as number, s), id !== undefined))

export function useFeatureBadge() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({ id, featured }: { id: number; featured: boolean }) => a.setBadgeFeatured(id, featured),
    onSuccess: () => qc.invalidateQueries({ queryKey: badgeKeys.all }),
  })
}
export function useCheckBadges() {
  const qc = useQueryClient()
  return useMutation({ mutationFn: a.checkAllBadges, onSuccess: () => qc.invalidateQueries({ queryKey: badgeKeys.all }) })
}

// ---- reputation ----
export const useMyReputation = () => useQuery(q(reputationKeys.sub('me'), a.getMyReputation))
export const useLevels = () => useQuery({ ...q(reputationKeys.sub('levels'), a.getLevels), staleTime: 60 * 60_000 })
export function useReputationHistory() {
  const query = useInfiniteQuery({
    queryKey: reputationKeys.list({ kind: 'history' }),
    initialPageParam: 1,
    queryFn: ({ pageParam, signal }) => a.getReputationHistory(pageParam, signal),
    getNextPageParam: (last) => (last.pagination.page < last.pagination.pages ? last.pagination.page + 1 : undefined),
  })
  const pages = query.data?.pages ?? []
  return { ...query, rows: pages.flatMap((p) => p.history), summary: pages[0]?.summary }
}

// ---- analytics ----
export const useOverview = () => useQuery(q(analyticsKeys.sub('overview'), a.getOverview))
export const useEngagement = () => useQuery(q(analyticsKeys.sub('engagement'), a.getEngagement))
export const useHeatmap = () => useQuery(q(analyticsKeys.sub('heatmap'), a.getHeatmap))
export const useComparison = () => useQuery(q(analyticsKeys.sub('comparison'), a.getComparison))
export const useImpact = () => useQuery(q(analyticsKeys.sub('impact'), a.getImpact))
export const useInsights = () => useQuery({ ...q(analyticsKeys.sub('insights'), a.getInsights), retry: false })
export const useWeeklySummary = () => useQuery(q(analyticsKeys.sub('weekly'), a.getWeeklySummary))
export const usePostAnalytics = (id: number | undefined) => useQuery(q(analyticsKeys.detail(id ?? 0), (s) => a.getPostAnalytics(id as number, s), id !== undefined))
export const useExport = () => useMutation({ mutationFn: (type: ExportType) => a.getExport(type) })
