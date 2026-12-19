import { useQuery } from '@tanstack/react-query'
import { activityKeys, getActivityFeed, getActivityPulse } from '../api'

/** Both lists are short-lived on the server (2 h and 30 min windows), so they refresh while the page is open. */
const REFRESH_MS = 30_000

export const useActivityFeed = () =>
  useQuery({ queryKey: activityKeys.sub('feed'), queryFn: ({ signal }) => getActivityFeed(signal), select: (d) => d.activities, refetchInterval: REFRESH_MS })
export const useActivityPulse = () =>
  useQuery({ queryKey: activityKeys.sub('pulse'), queryFn: ({ signal }) => getActivityPulse(signal), select: (d) => d.activities, refetchInterval: REFRESH_MS })
