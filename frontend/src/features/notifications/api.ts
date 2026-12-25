import { api } from '@/core/api'
import { createQueryKeys } from '@/core/query/keys'
import { toCursorPage } from '@/core/query/pagination'
import type { NotificationSettings, NotificationsResponse, SettingName, UnreadCountData } from './types'

export const notificationKeys = createQueryKeys('notifications')
export const unreadNotificationsKey = () => notificationKeys.sub('unread-count')

export type UnreadNotificationCount = UnreadCountData

export const getUnreadNotificationCount = (signal?: AbortSignal) =>
  api.get<UnreadNotificationCount>('/student/profile/notifications/unread-count', { signal })

export const notificationListKey = (filter: string, unreadOnly: boolean) => notificationKeys.sub('list', filter || 'all', unreadOnly ? 'unread' : 'everything')
/** Prefix matching every cached list, whatever its filter. */
export const notificationListsPrefix = () => notificationKeys.sub('list')
export const notificationSettingsKey = () => notificationKeys.sub('settings')

const PAGE_SIZE = 20

export async function getNotificationPage(filter: string, unreadOnly: boolean, cursor: string | undefined, signal?: AbortSignal) {
  const d = await api.get<NotificationsResponse>('/student/profile/notifications/all', {
    signal,
    query: { limit: PAGE_SIZE, before_id: cursor, type: filter || undefined, unread_only: unreadOnly ? 'true' : undefined },
  })
  return toCursorPage(d.notifications, { has_more: d.has_more, next_cursor: d.next_cursor })
}

/** There is no GET for the settings (removed server-side); the list response carries them, so ask for one row. */
export async function getNotificationSettings(signal?: AbortSignal): Promise<NotificationSettings> {
  const d = await api.get<NotificationsResponse>('/student/profile/notifications/all', { signal, query: { limit: 1 } })
  return { enable_notification: d.enable_notification, enable_notification_sound: d.enable_notification_sound }
}

export const markNotificationRead = (id: number) => api.post(`/student/profile/notifications/${id}/mark-read`)
export const markAllNotificationsRead = (type?: string) => api.post('/student/profile/notifications/mark-all-read', type ? { type } : undefined)
export const deleteNotification = (id: number) => api.delete(`/student/profile/notifications/${id}`)
export const deleteAllNotifications = () => api.delete('/student/profile/notifications/delete-all')
export const updateNotificationSetting = (setting: SettingName, value: boolean) => api.post('/student/profile/notifications/settings', { setting, value })

// ---- push devices ----

export const pushDevicesKey = () => notificationKeys.sub('push-devices')

export interface PushDevice {
  id: number
  device_label: string | null
  created_at: string | null
  last_used_at: string | null
}

/** Register this browser. The server answers with a device id to remember; the token itself is never sent back. */
export const registerPushDevice = (token: string, deviceLabel: string) =>
  api.post<{ device_id: number }>('/student/profile/fcm-token', { token, device_label: deviceLabel })
export const listPushDevices = async (signal?: AbortSignal) =>
  (await api.get<{ devices: PushDevice[] }>('/student/profile/fcm-tokens', { signal }))?.devices ?? []
/** Switch push off for one device; the person's other devices keep receiving. */
export const removePushDevice = (deviceId: number) => api.delete(`/student/profile/fcm-token/${deviceId}`)
