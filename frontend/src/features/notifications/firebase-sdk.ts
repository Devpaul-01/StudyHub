/**
 * Loads Firebase Messaging from Google's CDN when push is first switched on, so no npm dependency
 * is added and nothing loads for people who never opt in. Production allows the CDN and Firebase's
 * registration endpoints in the CSP (vercel.ts). Keep the version in step with the service worker.
 */
export const SDK_VERSION = '10.12.2'

export interface FirebaseWebConfig {
  apiKey: string
  authDomain?: string
  projectId: string
  storageBucket?: string
  messagingSenderId: string
  appId: string
}

export interface MessagingSdk {
  getToken: (opts: { vapidKey: string; serviceWorkerRegistration: ServiceWorkerRegistration }) => Promise<string>
  deleteToken: () => Promise<boolean>
}

interface AppModule {
  initializeApp: (config: FirebaseWebConfig) => unknown
}
interface MessagingModule {
  getMessaging: (app: unknown) => unknown
  getToken: (messaging: unknown, opts: { vapidKey: string; serviceWorkerRegistration: ServiceWorkerRegistration }) => Promise<string>
  deleteToken: (messaging: unknown) => Promise<boolean>
}

export async function loadMessaging(config: FirebaseWebConfig): Promise<MessagingSdk> {
  const base = `https://www.gstatic.com/firebasejs/${SDK_VERSION}`
  const [app, msg] = await Promise.all([
    import(/* @vite-ignore */ `${base}/firebase-app.js`) as Promise<AppModule>,
    import(/* @vite-ignore */ `${base}/firebase-messaging.js`) as Promise<MessagingModule>,
  ])
  const messaging = msg.getMessaging(app.initializeApp(config))
  return {
    getToken: (opts) => msg.getToken(messaging, opts),
    deleteToken: () => msg.deleteToken(messaging),
  }
}
