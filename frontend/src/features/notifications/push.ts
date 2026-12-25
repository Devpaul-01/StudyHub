import { env } from '@/core/config/env'
import type { FirebaseWebConfig } from './firebase-sdk'

export interface PushConfig {
  firebase: FirebaseWebConfig
  vapidKey: string
}

type PushEnv = Pick<
  typeof env,
  'VITE_FIREBASE_API_KEY' | 'VITE_FIREBASE_AUTH_DOMAIN' | 'VITE_FIREBASE_PROJECT_ID' | 'VITE_FIREBASE_STORAGE_BUCKET' | 'VITE_FIREBASE_MESSAGING_SENDER_ID' | 'VITE_FIREBASE_APP_ID' | 'VITE_FIREBASE_VAPID_KEY'
>

/** The Firebase web config, or `null` when push is not configured (any required value is missing). */
export function buildPushConfig(e: PushEnv = env): PushConfig | null {
  const firebase: FirebaseWebConfig = {
    apiKey: e.VITE_FIREBASE_API_KEY,
    projectId: e.VITE_FIREBASE_PROJECT_ID,
    messagingSenderId: e.VITE_FIREBASE_MESSAGING_SENDER_ID,
    appId: e.VITE_FIREBASE_APP_ID,
    ...(e.VITE_FIREBASE_AUTH_DOMAIN ? { authDomain: e.VITE_FIREBASE_AUTH_DOMAIN } : {}),
    ...(e.VITE_FIREBASE_STORAGE_BUCKET ? { storageBucket: e.VITE_FIREBASE_STORAGE_BUCKET } : {}),
  }
  if (!e.VITE_FIREBASE_VAPID_KEY || !firebase.apiKey || !firebase.projectId || !firebase.messagingSenderId || !firebase.appId) return null
  return { firebase, vapidKey: e.VITE_FIREBASE_VAPID_KEY }
}

/** The service worker URL; the config travels in its query string because the file is static. */
export function serviceWorkerUrl(config: PushConfig): string {
  return `/firebase-messaging-sw.js?${new URLSearchParams(config.firebase as unknown as Record<string, string>).toString()}`
}

export function browserSupportsPush(): boolean {
  return typeof window !== 'undefined' && 'Notification' in window && 'serviceWorker' in navigator && 'PushManager' in window
}

/** A short name for this browser on the settings screen, e.g. "Chrome on Windows". */
export function describeThisDevice(ua: string = typeof navigator === 'undefined' ? '' : navigator.userAgent): string {
  const browser = /Edg\//.test(ua) ? 'Edge' : /OPR\//.test(ua) ? 'Opera' : /Firefox\//.test(ua) ? 'Firefox' : /Chrome\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : 'Browser'
  const os = /Android/.test(ua) ? 'Android' : /iPhone|iPad|iPod/.test(ua) ? 'iOS' : /Windows/.test(ua) ? 'Windows' : /Mac OS X|Macintosh/.test(ua) ? 'macOS' : /Linux/.test(ua) ? 'Linux' : ''
  return os ? `${browser} on ${os}` : browser
}
