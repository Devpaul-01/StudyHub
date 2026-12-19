import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useNavigate } from 'react-router'
import { toast } from 'sonner'
import { paths } from '@/app/paths'
import { acceptInvite, approveJoinRequest, cancelJoinRequest, declineInvite, joinThread, rejectJoinRequest, threadKeys } from '../api'

/** Joining, inviting and approving all change several lists at once, so each refreshes the whole `threads` scope. */
function useRefresh() {
  const qc = useQueryClient()
  return () => qc.invalidateQueries({ queryKey: threadKeys.all })
}

/** Join an open thread, or send a request when it needs approval. Joining goes straight to the room. */
export function useJoinThread() {
  const refresh = useRefresh()
  const navigate = useNavigate()
  return useMutation({
    mutationFn: ({ threadId, message }: { threadId: number; message?: string }) => joinThread(threadId, message),
    onSuccess: (result, { threadId }) => {
      if (result?.joined) {
        toast.success("You've joined the thread")
        navigate(paths.thread(threadId))
      } else {
        toast.success('Request sent. The owner has been notified.')
      }
    },
    onSettled: refresh,
  })
}

export function useAcceptInvite() {
  const refresh = useRefresh()
  const navigate = useNavigate()
  return useMutation({
    mutationFn: acceptInvite,
    onSuccess: (result) => {
      toast.success("You've joined the thread")
      if (result?.thread_id) navigate(paths.thread(result.thread_id))
    },
    onSettled: refresh,
  })
}

export function useDeclineInvite() {
  const refresh = useRefresh()
  return useMutation({ mutationFn: declineInvite, meta: { successMessage: 'Invite declined' }, onSettled: refresh })
}

export function useCancelJoinRequest() {
  const refresh = useRefresh()
  return useMutation({ mutationFn: cancelJoinRequest, meta: { successMessage: 'Request cancelled' }, onSettled: refresh })
}

export function useApproveRequest() {
  const refresh = useRefresh()
  return useMutation({
    mutationFn: ({ threadId, requestId }: { threadId: number; requestId: number }) => approveJoinRequest(threadId, requestId),
    meta: { successMessage: 'Request approved' },
    onSettled: refresh,
  })
}

export function useRejectRequest() {
  const refresh = useRefresh()
  return useMutation({
    mutationFn: ({ threadId, requestId }: { threadId: number; requestId: number }) => rejectJoinRequest(threadId, requestId),
    meta: { successMessage: 'Request declined' },
    onSettled: refresh,
  })
}
