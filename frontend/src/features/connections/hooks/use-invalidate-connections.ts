import { useQueryClient } from '@tanstack/react-query'
import { connectionKeys } from '../api'

/**
 * For other features that change who is connected to whom (blocking from a conversation, say):
 * call the returned function after the change so every ConnectButton and connection list refreshes.
 */
export function useInvalidateConnections() {
  const qc = useQueryClient()
  return () => qc.invalidateQueries({ queryKey: connectionKeys.all })
}
