import { notificationState } from './notification.state.js';
import { notificationAPI } from './notification.api.js';
import { createNotificationCard } from './notification.templates.js';
import { updateBadgeCount, adjustBadgeCount, showEmptyNotifications, getLoadingSkeletonState, createLatestGuard } from './notification.utils.js';
import { NOTIFICATION_TYPES } from './notification.constants.js';

// Delete a single notification
export async function handleDeleteNotification(id, event) {
  if (event) {
    event.stopPropagation();
  }

  try {
    const response = await notificationAPI.deleteNotification(id);
    
    if (response.status === 'success') {
      const section = document.querySelector("section#notifications");
      const element = section.querySelector(`[data-notification-id="${id}"]`);
      
      // Deleting an unread card must lower the badge too (audit NOTIF-18).
      if (element && !element.classList.contains('read')) {
        adjustBadgeCount(-1);
      }

      if (element) {
        element.style.opacity = '0';
        element.style.transition = 'opacity 0.3s ease';
        setTimeout(() => element.remove(), 300);
      }

      showToast('Notification deleted', 'success');
    } else {
      showToast(response.message || 'Failed to delete notification', 'error');
    }
  } catch (error) {
    console.error('Delete notification error:', error);
    showToast('Failed to delete notification', 'error');
  }
}

/**
 * Load all notifications at once (no cursor/pagination)
 */
const loadGuard = createLatestGuard();

const LOAD_MORE_HTML = `
  <div class="notification-load-more">
    <button type="button" class="notification-load-more-btn" data-action="load-more-notifications">
      Load more
    </button>
  </div>`;

function appendCards(container, notifications) {
  container.querySelector('.notification-load-more')?.remove();
  const fragment = document.createDocumentFragment();
  notifications.forEach((notification) => {
    const tempDiv = document.createElement('div');
    tempDiv.innerHTML = createNotificationCard(notification);
    fragment.appendChild(tempDiv.firstElementChild);
  });
  container.appendChild(fragment);
  if (notificationState.canLoadMore()) {
    container.insertAdjacentHTML('beforeend', LOAD_MORE_HTML);
  }
}

export async function loadNotifications() {
  const container = document.getElementById("notifications-list-container");
  if (!container) return;

  // Latest call wins: a call made while another is in flight supersedes it
  // instead of being dropped (audit NOTIF-15).
  const ticket = loadGuard.next();

  console.log('🔄 Loading all notifications...');

  try {
    notificationState.setLoading(true);

    // Show loading skeleton
    container.innerHTML = getLoadingSkeletonState();

    const response = await notificationAPI.getNotifications(notificationState.getActiveType());
    if (!loadGuard.isLatest(ticket)) return;  // a newer load owns the list now

    const data = response.data;
    const notifications = data.notifications || [];
    
    console.log(`✅ Loaded ${notifications.length} notifications`);

    // Update settings toggles
    const enableNotifToggle = document.getElementById('toggle-notification');
    const enableSoundToggle = document.getElementById("toggle-notification-sound");
    
    if (enableNotifToggle) {
      enableNotifToggle.checked = data.enable_notification !== false;
    }
    if (enableSoundToggle) {
      enableSoundToggle.checked = data.enable_notification_sound !== false;
    }
    notificationState.setSoundEnabled(data.enable_notification_sound !== false);

    // Update badge count
    updateBadgeCount(data.unread_count || 0);

    // Batch 2: (re)render the filter chips so the active one stays
    // highlighted after a reload (e.g. pull-to-refresh).
    renderFilterChips();

    // Clear container
    container.innerHTML = '';

    // Show empty state if no notifications
    if (notifications.length === 0) {
      container.innerHTML = showEmptyNotifications();
      return;
    }

    // First page; "Load more" follows the cursor (audit NOTIF-14)
    notificationState.reset();
    notificationState.updateHasMore(Boolean(data.has_more));
    notificationState.updateCursor(data.next_cursor || null);
    appendCards(container, notifications);

  } catch (error) {
    if (!loadGuard.isLatest(ticket)) return;
    console.error('❌ Load notifications error:', error);

    container.innerHTML = `
      <div style="text-align: center; padding: 2rem; color: var(--text-secondary);">
        <p>Failed to load notifications. Please try again.</p>
      </div>
    `;

  } finally {
    if (loadGuard.isLatest(ticket)) notificationState.setLoading(false);
  }
}

/**
 * Append the next page. Shares the latest-wins guard with loadNotifications(), so
 * switching filter while a page is in flight discards that page.
 */
export async function loadMoreNotifications() {
  const container = document.getElementById("notifications-list-container");
  if (!container || !notificationState.canLoadMore()) return;

  const ticket = loadGuard.next();
  const button = container.querySelector('.notification-load-more-btn');
  if (button) { button.disabled = true; button.textContent = 'Loading…'; }

  try {
    notificationState.setLoading(true);
    const response = await notificationAPI.getNotifications(
      notificationState.getActiveType(), notificationState.getLastCursor(),
    );
    if (!loadGuard.isLatest(ticket)) return;

    const data = response.data || {};
    notificationState.setLoading(false);
    notificationState.updateHasMore(Boolean(data.has_more));
    notificationState.updateCursor(data.next_cursor || null);
    updateBadgeCount(data.unread_count || 0);
    appendCards(container, data.notifications || []);
  } catch (error) {
    if (!loadGuard.isLatest(ticket)) return;
    console.error('❌ Load more notifications error:', error);
    showToast('Could not load more notifications', 'error');
    if (button) { button.disabled = false; button.textContent = 'Load more'; }
  } finally {
    if (loadGuard.isLatest(ticket)) notificationState.setLoading(false);
  }
}

// Toggle notification settings modal
export function toggleNotificationSettings() {
  const modal = document.getElementById("notification-settings-modal");
  const button = document.querySelector('[data-action="toggle-notification-options"]');
  
  if (modal) {
    const isHidden = modal.classList.contains('hidden');
    modal.classList.toggle('hidden');
    
    // On mobile, position the modal better
    if (!isHidden && window.innerWidth < 768 && button) {
      const buttonRect = button.getBoundingClientRect();
      const modalHeight = modal.offsetHeight;
      const viewportHeight = window.innerHeight;
      
      // Position below button if there's space, otherwise above
      if (buttonRect.bottom + modalHeight + 20 < viewportHeight) {
        modal.style.top = `${buttonRect.bottom + 10}px`;
        modal.style.bottom = 'auto';
      } else {
        modal.style.top = 'auto';
        modal.style.bottom = `${viewportHeight - buttonRect.top + 10}px`;
      }
    }
  }
}

// Shared by both settings toggles. The desired state is sent explicitly, so a
// retry, a double click or a second tab cannot flip the setting back
// (audit NOTIF-19), and the checkbox is set from the server's answer.
async function saveToggle(elementId, setting, value, send, successMessage) {
  const element = document.getElementById(elementId);

  try {
    const response = await send({ setting, value: Boolean(value) });

    if (response.status !== 'success') {
      showToast(response.message || 'Failed to update settings', 'error');
      if (element) element.checked = !value;
      return null;
    }

    const saved = response.data?.new_value;
    if (element && typeof saved === 'boolean') element.checked = saved;
    showToast(successMessage, 'success');
    return typeof saved === 'boolean' ? saved : Boolean(value);
  } catch (error) {
    console.error(`Toggle ${setting} error:`, error);
    showToast('Failed to update settings', 'error');
    if (element) element.checked = !value;
    return null;
  }
}

// Handle enable/disable notifications
export async function handleToggleNotification(value) {
  await saveToggle(
    'toggle-notification', 'enable_notification', value,
    (data) => notificationAPI.toggleEnableNotification(data),
    'Notification settings updated',
  );
}

// Handle enable/disable notification sound
export async function handleToggleNotificationSound(value) {
  const saved = await saveToggle(
    'toggle-notification-sound', 'enable_notification_sound', value,
    (data) => notificationAPI.toggleEnableNotificationSound(data),
    'Sound settings updated',
  );
  if (saved !== null) notificationState.setSoundEnabled(saved);
}

// No longer needed - removed infinite scroll functionality
// All notifications load at once

// ============================================================================
// BATCH 2: FILTER CHIPS
// ============================================================================

/**
 * Render the filter chip row from NOTIFICATION_TYPES, highlighting
 * whichever one is currently active in notificationState.
 */
export function renderFilterChips() {
  const container = document.getElementById('notification-filter-chips');
  if (!container) return;

  const active = notificationState.getActiveType();

  container.innerHTML = NOTIFICATION_TYPES.map(({ value, label }) => `
    <button type="button"
            class="notification-filter-chip${value === active ? ' active' : ''}"
            data-action="filter-notifications"
            data-type="${value}"
            style="flex: 0 0 auto; padding: 6px 14px; border-radius: 999px; font-size: 0.85rem;
                   border: 1px solid ${value === active ? 'var(--accent, #6366F1)' : 'var(--border-light, #ddd)'};
                   background: ${value === active ? 'var(--accent, #6366F1)' : 'transparent'};
                   color: ${value === active ? '#fff' : 'inherit'};
                   cursor: pointer; white-space: nowrap;">
      ${label}
    </button>
  `).join('');
}

/**
 * Switch the active filter and reload the list scoped to it.
 */
export async function handleFilterNotifications(type) {
  notificationState.setActiveType(type);
  await loadNotifications();
}

// ============================================================================
// BATCH 2: BULK ACTIONS
// ============================================================================

/**
 * Mark every notification read (scoped to the active filter, if any), then
 * reload the list so read-state and the unread badge reflect it
 * immediately rather than waiting for the next natural refresh.
 */
export async function handleMarkAllRead() {
  try {
    const type = notificationState.getActiveType();
    const response = await notificationAPI.markAllRead(type || undefined);

    if (response.status === 'success') {
      const count = response.data?.marked_count ?? 0;
      showToast(count > 0 ? `Marked ${count} notification(s) as read` : 'Nothing to mark as read', 'success');
      await loadNotifications();
    } else {
      showToast(response.message || 'Failed to mark notifications as read', 'error');
    }
  } catch (error) {
    console.error('Mark all read error:', error);
    showToast('Failed to mark notifications as read', 'error');
  }
}

/**
 * "Clear read notifications": deletes only already-read notifications
 * (scoped to the active filter, if any) rather than everything, so this
 * can't accidentally wipe out something the user hasn't seen yet. A plain
 * "delete everything" is intentionally not exposed in the UI for the same
 * reason — read_only=true is always passed here.
 */
export async function handleClearReadNotifications() {
  try {
    const type = notificationState.getActiveType();
    const response = await notificationAPI.deleteAll({ type: type || undefined, readOnly: true });

    if (response.status === 'success') {
      const count = response.data?.deleted_count ?? 0;
      showToast(count > 0 ? `Cleared ${count} notification(s)` : 'No read notifications to clear', 'success');
      await loadNotifications();
    } else {
      showToast(response.message || 'Failed to clear notifications', 'error');
    }
  } catch (error) {
    console.error('Clear read notifications error:', error);
    showToast('Failed to clear notifications', 'error');
  }
}