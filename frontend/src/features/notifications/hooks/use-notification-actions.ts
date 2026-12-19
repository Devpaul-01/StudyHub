import { useMutation, useQueryClient } from '@tanstack/react-query'
import {
  deleteAllNotifications, deleteNotification, markAllNotificationsRead, markNotificationRead, notificationKeys,
  notificationListsPrefix, notificationSettingsKey, unreadNotificationsKey, updateNotificationSetting,
} from '../api'
import { findItem, markItemRead, removeItem, type NotificationPages } from '../cache'
import type { NotificationSettings, SettingName, UnreadCountData } from '../types'

function useListCaches() {
  const qc = useQueryClient()
  const lists = () => qc.getQueriesData<NotificationPages>({ queryKey: notificationListsPrefix() })
  const patchLists = (fn: (d: NotificationPages) => NotificationPages) =>
    qc.setQueriesData<NotificationPages>({ queryKey: notificationListsPrefix() }, (old) => (old ? fn(old) : old))
  const bumpUnread = (delta: number) =>
    qc.setQueryData<UnreadCountData>(unreadNotificationsKey(), (old) => (old ? { ...old, unread_count: Math.max(0, old.unread_count + delta) } : old))
  return { qc, lists, patchLists, bumpUnread }
}

/** Mark one read right away; the server confirms in the background and a failure rolls back by refetching. */
export function useMarkNotificationRead() {
  const { qc, lists, patchLists, bumpUnread } = useListCaches()
  return useMutation({
    mutationFn: markNotificationRead,
    meta: { errorToast: false },
    onMutate: (id: number) => {
      const was = findItem(lists().map(([, d]) => d), id)
      patchLists((d) => markItemRead(d, id))
      if (was && !was.is_read) bumpUnread(-1)
    },
    onError: () => void qc.invalidateQueries({ queryKey: notificationKeys.all }),
  })
}

export function useMarkAllRead() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (filter: string) => markAllNotificationsRead(filter || undefined),
    meta: { successMessage: 'All caught up' },
    onSettled: () => qc.invalidateQueries({ queryKey: notificationKeys.all }),
  })
}

export function useDeleteNotification() {
  const { qc, lists, patchLists, bumpUnread } = useListCaches()
  return useMutation({
    mutationFn: deleteNotification,
    onMutate: (id: number) => {
      const was = findItem(lists().map(([, d]) => d), id)
      patchLists((d) => removeItem(d, id))
      if (was && !was.is_read) bumpUnread(-1)
    },
    onError: () => void qc.invalidateQueries({ queryKey: notificationKeys.all }),
  })
}

export function useDeleteAllNotifications() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: deleteAllNotifications,
    meta: { successMessage: 'Notifications cleared' },
    onSettled: () => qc.invalidateQueries({ queryKey: notificationKeys.all }),
  })
}

/** Flip a setting in the UI immediately; roll back if the server refuses. */
export function useUpdateNotificationSetting() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({ setting, value }: { setting: SettingName; value: boolean }) => updateNotificationSetting(setting, value),
    onMutate: async ({ setting, value }) => {
      await qc.cancelQueries({ queryKey: notificationSettingsKey() })
      const previous = qc.getQueryData<NotificationSettings>(notificationSettingsKey())
      qc.setQueryData<NotificationSettings>(notificationSettingsKey(), (old) => (old ? { ...old, [setting]: value } : old))
      return { previous }
    },
    onError: (_e, _v, ctx) => qc.setQueryData(notificationSettingsKey(), ctx?.previous),
    onSettled: () => qc.invalidateQueries({ queryKey: notificationSettingsKey() }),
  })
}
