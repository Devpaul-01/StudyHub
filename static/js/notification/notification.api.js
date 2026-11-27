// Notification API calls

export const notificationAPI = {
  /**
   * One page of notifications, newest first.
   * @param {string} type      optional filter chip value (see notification.constants.js)
   * @param {number} beforeId  optional cursor: the previous page's next_cursor
   * Response data includes has_more and next_cursor.
   */
  async getNotifications(type, beforeId) {
    const params = new URLSearchParams();
    if (type) params.set('type', type);
    if (beforeId) params.set('before_id', String(beforeId));
    const qs = params.toString() ? `?${params}` : '';
    return api.get(`/profile/notifications/all${qs}`);
  },

  async toggleEnableNotification(data) {
    const response = await api.post("/profile/notifications/settings", data);
    return response;
  },

  async toggleEnableNotificationSound(data) {
    const response = await api.post("/profile/notifications/settings", data);
    return response;
  },

  async deleteNotification(id) {
    const response = await api.delete(`/profile/notifications/${id}`);
    return response;
  },

  async markAsRead(id) {
    const response = await api.post(`/profile/notifications/${id}/mark-read`);
    return response;
  },

  /**
   * Batch 2: mark every notification read, optionally scoped to one type
   * (see NOTIFICATION_TYPES in notification.constants.js for valid values).
   */
  async markAllRead(type) {
    const response = await api.post('/profile/notifications/mark-all-read', type ? { type } : {});
    return response;
  },

  /**
   * Batch 2: delete notifications in bulk. With no args, deletes
   * everything; pass { readOnly: true } to only delete already-read
   * notifications ("Clear read"), and/or { type } to scope to one
   * category.
   */
  async deleteAll({ type, readOnly } = {}) {
    const params = new URLSearchParams();
    if (type) params.set('type', type);
    if (readOnly) params.set('read_only', 'true');
    const qs = params.toString();
    const response = await api.delete(`/profile/notifications/delete-all${qs ? `?${qs}` : ''}`);
    return response;
  },

  // Count only (audit NOTIF-07): don't download the list to read one number.
  async getUnreadCount() {
    const response = await api.get('/profile/notifications/unread-count');
    return {
      count: response.data?.unread_count || 0,
      soundEnabled: response.data?.enable_notification_sound !== false,
    };
  }
};
