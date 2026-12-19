import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { cursorPagination, flattenPages, toCursorPage } from '@/core/query/pagination'
import * as a from '../api'
import { homeworkKeys, type AssignmentFilters, type FeedFilters } from '../api'
import type { AssignmentInput, AssignmentQuickAction, FeedbackInput, HelpStatus } from '../types'

export function useAssignments(filters: AssignmentFilters) {
  const q = useInfiniteQuery({
    queryKey: homeworkKeys.list({ kind: 'assignments', ...filters }),
    queryFn: async ({ pageParam, signal }) => {
      const d = await a.getAssignments(filters, pageParam, signal)
      return { ...toCursorPage(d.assignments, d), stats: d.stats, total: d.total }
    },
    ...cursorPagination,
  })
  return { ...q, items: flattenPages(q.data?.pages), stats: q.data?.pages[0]?.stats, total: q.data?.pages[0]?.total ?? 0 }
}

export function useHelpFeed(filters: FeedFilters) {
  const q = useInfiniteQuery({
    queryKey: homeworkKeys.list({ kind: 'feed', ...filters }),
    queryFn: async ({ pageParam, signal }) => {
      const d = await a.getFeed(filters, pageParam, signal)
      return { ...toCursorPage(d.homework, d), subjects: d.available_subjects ?? [], message: d.message }
    },
    ...cursorPagination,
  })
  return { ...q, items: flattenPages(q.data?.pages), subjects: q.data?.pages[0]?.subjects ?? [], message: q.data?.pages[0]?.message }
}

export const useMyHelpRequests = (status: HelpStatus | 'all') =>
  useQuery({ queryKey: homeworkKeys.sub('requests', status), queryFn: ({ signal }) => a.getMyHelpRequests(status, signal) })
export const useHelping = (status: HelpStatus | 'all') =>
  useQuery({ queryKey: homeworkKeys.sub('helping', status), queryFn: ({ signal }) => a.getHelping(status, signal) })
export const useSubmission = (id: number | undefined) =>
  useQuery({ queryKey: homeworkKeys.detail(`submission-${id}`), queryFn: ({ signal }) => a.getSubmission(id as number, signal), enabled: id !== undefined })
export const useAssignmentHelpers = (id: number | undefined) =>
  useQuery({ queryKey: homeworkKeys.sub('helpers', id ?? 0), queryFn: ({ signal }) => a.getAssignmentHelpers(id as number, signal), enabled: id !== undefined })

export const useStats = () => useQuery({ queryKey: homeworkKeys.sub('stats'), queryFn: ({ signal }) => a.getStats(signal) })
export const useCharts = () => useQuery({ queryKey: homeworkKeys.sub('charts'), queryFn: ({ signal }) => a.getCharts(signal) })
export const useStreak = () => useQuery({ queryKey: homeworkKeys.sub('streak'), queryFn: ({ signal }) => a.getStreak(signal) })
export const useChampions = () => useQuery({ queryKey: homeworkKeys.sub('champions'), queryFn: ({ signal }) => a.getChampions(signal) })

/** Every homework mutation changes lists, counts and charts together, so refresh the whole scope. */
function useRefresh() {
  const qc = useQueryClient()
  return () => qc.invalidateQueries({ queryKey: homeworkKeys.all })
}

export function useCreateAssignment() {
  const refresh = useRefresh()
  return useMutation({ mutationFn: (b: AssignmentInput) => a.createAssignment(b), meta: { successMessage: 'Assignment added' }, onSuccess: refresh })
}
export function useUpdateAssignment() {
  const refresh = useRefresh()
  return useMutation({
    mutationFn: ({ id, body }: { id: number; body: Parameters<typeof a.updateAssignment>[1] }) => a.updateAssignment(id, body),
    meta: { successMessage: 'Assignment updated' },
    onSuccess: refresh,
  })
}
export function useDeleteAssignment() {
  const refresh = useRefresh()
  return useMutation({ mutationFn: (id: number) => a.deleteAssignment(id), meta: { successMessage: 'Assignment deleted' }, onSuccess: refresh })
}
export function useAssignmentAction() {
  const refresh = useRefresh()
  return useMutation({ mutationFn: ({ id, action }: { id: number; action: AssignmentQuickAction }) => a.assignmentAction(id, action), onSuccess: refresh })
}
export function useOfferHelp() {
  const refresh = useRefresh()
  return useMutation({ mutationFn: (assignmentId: number) => a.offerHelp(assignmentId), meta: { successMessage: 'You’re now helping' }, onSuccess: refresh })
}
export function useSubmitSolution() {
  const refresh = useRefresh()
  return useMutation({ mutationFn: ({ id, text }: { id: number; text: string }) => a.submitSolution(id, text), meta: { successMessage: 'Solution sent' }, onSuccess: refresh })
}
export function useGiveFeedback() {
  const refresh = useRefresh()
  return useMutation({ mutationFn: ({ id, body }: { id: number; body: FeedbackInput }) => a.giveFeedback(id, body), meta: { successMessage: 'Feedback sent' }, onSuccess: refresh })
}
export function useCancelSubmission() {
  const refresh = useRefresh()
  return useMutation({ mutationFn: (id: number) => a.cancelSubmission(id), meta: { successMessage: 'Help request cancelled' }, onSuccess: refresh })
}
