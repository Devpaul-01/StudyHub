// Notification filter chips.
//
// These mirror services/notification_types.GROUPS exactly (same values, labels
// and order): each value is accepted as the "type" param by
// GET /profile/notifications/all and POST .../mark-all-read.
// tests/unit/test_notification_types.py fails if the two drift apart
// (audit NOTIF-11). "Messages" was removed: nothing produces that type.
export const NOTIFICATION_TYPES = [
  { value: '',            label: 'All' },
  { value: 'engagements', label: 'Engagement' },
  { value: 'mentions',    label: 'Mentions' },
  { value: 'connections', label: 'Connections' },
  { value: 'threads',     label: 'Threads' },
  { value: 'homework',    label: 'Homework' },
  { value: 'badges',      label: 'Badges' },
];
