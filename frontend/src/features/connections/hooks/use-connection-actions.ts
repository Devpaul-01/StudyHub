import { useMutation, useQueryClient } from '@tanstack/react-query'
import {
  acceptConnectionRequest,
  blockUser,
  cancelConnectionRequest,
  connectionKeys,
  markReceivedSeen,
  rejectConnectionRequest,
  removeConnection,
  unblockUser,
} from '../api'

/**
 * Every action here changes who is connected to whom, so each one refreshes the whole `connections`
 * scope (lists, the badge count and the ConnectButton state) once it settles. Failures toast by default.
 */
function useConnectionMutation<TVars>(mutationFn: (vars: TVars) => Promise<unknown>, successMessage?: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn,
    meta: { successMessage },
    onSettled: () => qc.invalidateQueries({ queryKey: connectionKeys.all }),
  })
}

export const useAcceptRequest = () => useConnectionMutation(acceptConnectionRequest, "You're now connected")
export const useRejectRequest = () => useConnectionMutation(rejectConnectionRequest, 'Request declined')
export const useCancelRequest = () => useConnectionMutation(cancelConnectionRequest, 'Request cancelled')
export const useRemoveConnection = () => useConnectionMutation(removeConnection, 'Connection removed')
export const useBlockUser = () => useConnectionMutation(blockUser, 'User blocked')
export const useUnblockUser = () => useConnectionMutation(unblockUser, 'User unblocked')

/** Clears the Connections badge once the received requests have been shown. Silent: it is bookkeeping. */
export function useMarkReceivedSeen() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: markReceivedSeen,
    meta: { errorToast: false },
    onSuccess: () => qc.invalidateQueries({ queryKey: connectionKeys.all }),
  })
}
