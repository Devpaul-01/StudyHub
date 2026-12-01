/**
 * FIREBASE MESSAGING SERVICE WORKER
 *
 * Shows push notifications when the tab is closed or in the background. It is
 * served from the site root by app.py's firebase_messaging_sw(), which replaces
 * the config marker below with the project's Firebase config from the
 * environment (see services/push_config.py). Nothing is edited by hand here, and
 * if push is not configured the route 404s so this never registers.
 *
 * Service workers cannot use ES-module imports, so the "compat" build is loaded
 * with importScripts(), as Firebase's own setup instructions specify.
 *
 * Messages are data-only (title, body, link, type): a message carrying a
 * "notification" key is displayed by the SDK itself and its click target cannot
 * be controlled, whereas here the click opens the notification's own link.
 */

importScripts('https://www.gstatic.com/firebasejs/10.12.2/firebase-app-compat.js');
importScripts('https://www.gstatic.com/firebasejs/10.12.2/firebase-messaging-compat.js');

const FIREBASE_CONFIG = /*__FIREBASE_CONFIG__*/null;
const APP_HOME = '/student/profile/homepage';

// Only same-origin app paths may be opened from a push (the payload is data).
function safeLink(link) {
  return typeof link === 'string' && link.startsWith('/') && !link.startsWith('//') ? link : APP_HOME;
}

if (FIREBASE_CONFIG) {
  firebase.initializeApp(FIREBASE_CONFIG);
  const messaging = firebase.messaging();

  // A foreground push (tab open and focused) is handled by the page itself.
  messaging.onBackgroundMessage((payload) => {
    const data = payload.data || {};
    self.registration.showNotification(data.title || 'StudyHub', {
      body: data.body || '',
      icon: '/static/default-avatar.png',
      data: { link: safeLink(data.link) },
    });
  });
}

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const link = safeLink(event.notification.data && event.notification.data.link);
  event.waitUntil(clients.openWindow(link));
});
