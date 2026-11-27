// Client side of cursor pagination (audit NOTIF-14).
import test from 'node:test';
import assert from 'node:assert/strict';

const requests = [];
globalThis.api = { get: async (url) => { requests.push(url); return { status: 'success', data: {} }; } };

const { notificationAPI } = await import('../../static/js/notification/notification.api.js');
const { notificationState } = await import('../../static/js/notification/notification.state.js');

test('first page has no query string', async () => {
  requests.length = 0;
  await notificationAPI.getNotifications();
  assert.deepEqual(requests, ['/profile/notifications/all']);
});

test('filter and cursor are sent as query params', async () => {
  requests.length = 0;
  await notificationAPI.getNotifications('threads', 42);
  assert.deepEqual(requests, ['/profile/notifications/all?type=threads&before_id=42']);
});

test('filter values are URL-encoded', async () => {
  requests.length = 0;
  await notificationAPI.getNotifications('a b&c');
  assert.equal(requests[0], '/profile/notifications/all?type=a+b%26c');
});

test('load more is available only while the server reports more and nothing is loading', () => {
  notificationState.reset();
  notificationState.updateHasMore(true);
  notificationState.updateCursor(77);
  assert.equal(notificationState.canLoadMore(), true);
  assert.equal(notificationState.getLastCursor(), 77);

  notificationState.setLoading(true);
  assert.equal(notificationState.canLoadMore(), false);

  notificationState.setLoading(false);
  notificationState.updateHasMore(false);
  assert.equal(notificationState.canLoadMore(), false);
});

test('reset clears the cursor for a fresh list (filter change / refresh)', () => {
  notificationState.updateCursor(5);
  notificationState.updateHasMore(false);
  notificationState.reset();
  assert.equal(notificationState.getLastCursor(), null);
  assert.equal(notificationState.canLoadMore(), true);
});
