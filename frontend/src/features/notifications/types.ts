export interface NotificationItem {
  id: number
  title: string
  body: string
  type: string
  related_type: string | null
  related_id: number | null
  /** An app path. The server still writes the old `/student/...` URLs, which the legacy redirects resolve. */
  link: string | null
  is_read: boolean
  created_at: string
  read_at: string | null
}

/** GET /student/profile/notifications/all (`data`). */
export interface NotificationsResponse {
  notifications: NotificationItem[]
  enable_notification: boolean
  enable_notification_sound: boolean
  unread_count: number
  count: number
  has_more: boolean
  next_cursor: number | null
}

export interface NotificationSettings {
  enable_notification: boolean
  enable_notification_sound: boolean
}

export type SettingName = keyof NotificationSettings

/** The filter chips, mirroring `GROUPS` in services/notification_types.py. `''` is "All". */
export const FILTERS = [
  { value: '', label: 'All' },
  { value: 'engagements', label: 'Engagement' },
  { value: 'mentions', label: 'Mentions' },
  { value: 'connections', label: 'Connections' },
  { value: 'threads', label: 'Threads' },
  { value: 'homework', label: 'Homework' },
  { value: 'badges', label: 'Badges' },
] as const
export type FilterValue = (typeof FILTERS)[number]['value']

/** GET /student/profile/notifications/unread-count (`data`). */
export interface UnreadCountData {
  unread_count: number
  enable_notification_sound?: boolean
}
