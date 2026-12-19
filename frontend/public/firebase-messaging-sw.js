/**
 * Push service worker. Shows a notification when a push arrives while StudyHub is closed or in the
 * background, and opens the notification's link when it is clicked.
 *
 * It is a static file served from the site root. The Firebase web config is public and reaches it
 * through the query string it is registered with (see src/features/notifications/push.ts), so no
 * build step has to edit this file. Without a complete config it does nothing.
 *
 * Service workers cannot use ES-module imports, so Firebase's "compat" build is loaded with
 * importScripts(), as Firebase's own setup instructions specify. Keep the version in step with
 * SDK_VERSION in src/features/notifications/firebase-sdk.ts.
 *
 * Messages are data-only (title, body, link, type): a message carrying a "notification" key is
 * displayed by the SDK itself and its click target cannot be controlled.
 */
importScripts('https://www.gstatic.com/firebasejs/10.12.2/firebase-app-compat.js')
importScripts('https://www.gstatic.com/firebasejs/10.12.2/firebase-messaging-compat.js')

const params = new URL(self.location.href).searchParams
const CONFIG_KEYS = ['apiKey', 'authDomain', 'projectId', 'storageBucket', 'messagingSenderId', 'appId']
const REQUIRED = ['apiKey', 'projectId', 'messagingSenderId', 'appId']
const config = {}
for (const key of CONFIG_KEYS) {
  const value = params.get(key)
  if (value) config[key] = value
}

// The push payload is data, so only same-origin app paths may be opened from it.
function safeLink(link) {
  return typeof link === 'string' && link.startsWith('/') && !link.startsWith('//') && !link.includes('\\') ? link : '/'
}

if (REQUIRED.every((key) => config[key])) {
  firebase.initializeApp(config)
  const messaging = firebase.messaging()

  // A push that arrives while a StudyHub tab is open and focused is not shown here: the page gets
  // the same notification over its socket.
  messaging.onBackgroundMessage((payload) => {
    const data = payload.data || {}
    return self.registration.showNotification(data.title || 'StudyHub', {
      body: data.body || '',
      icon: '/favicon.svg',
      data: { link: safeLink(data.link) },
    })
  })
}

self.addEventListener('notificationclick', (event) => {
  event.notification.close()
  const link = safeLink(event.notification.data && event.notification.data.link)
  event.waitUntil(
    (async () => {
      const windows = await clients.matchAll({ type: 'window', includeUncontrolled: true })
      const open = windows.find((w) => new URL(w.url).origin === self.location.origin)
      if (open) {
        await open.focus()
        try {
          await open.navigate(link)
          return
        } catch {
          // Fall through to a new window.
        }
      }
      await clients.openWindow(link)
    })(),
  )
})
