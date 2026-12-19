import { useCallback, useState } from 'react'
import { toast } from 'sonner'
import { useCurrentUser } from '@/core/auth/use-auth'
import { usePersistentState } from '@/lib/use-persistent-state'
import { clearFcmToken, saveFcmToken } from '../api'
import { loadMessaging, type MessagingSdk } from '../firebase-sdk'
import { browserSupportsPush, buildPushConfig, serviceWorkerUrl } from '../push'

/**
 * - `unconfigured`: no Firebase config in this build, so the opt-in is hidden.
 * - `unsupported`: this browser has no service workers or Push API (e.g. iOS Safari outside a home-screen app).
 * - `blocked`: the browser permission is "denied"; only the person can undo that in browser settings.
 * - `off` / `on`: this device is not / is registered for push.
 */
export type PushState = 'unconfigured' | 'unsupported' | 'blocked' | 'off' | 'on'

export function usePush() {
  const me = useCurrentUser()
  const config = buildPushConfig()
  // The server has no "is this device registered?" endpoint, so remember it per person on this browser.
  const [enabled, setEnabled] = usePersistentState(`push-enabled:${me.id}`, false)
  const [denied, setDenied] = useState(() => browserSupportsPush() && Notification.permission === 'denied')
  const [busy, setBusy] = useState(false)

  const state: PushState = !config
    ? 'unconfigured'
    : !browserSupportsPush()
      ? 'unsupported'
      : denied || Notification.permission === 'denied'
        ? 'blocked'
        : enabled && Notification.permission === 'granted'
          ? 'on'
          : 'off'

  const enable = useCallback(async () => {
    if (!config || busy) return false
    setBusy(true)
    try {
      const permission = await Notification.requestPermission()
      if (permission !== 'granted') {
        setDenied(permission === 'denied')
        toast.error(permission === 'denied' ? 'Notifications are blocked for this site in your browser settings.' : 'Notification permission was not granted.')
        return false
      }
      await navigator.serviceWorker.register(serviceWorkerUrl(config))
      const registration = await navigator.serviceWorker.ready
      const sdk = await loadMessaging(config.firebase)
      const token = await sdk.getToken({ vapidKey: config.vapidKey, serviceWorkerRegistration: registration })
      if (!token) throw new Error('No push token')
      await saveFcmToken(token)
      setEnabled(true)
      toast.success('Push notifications are on for this device.')
      return true
    } catch {
      toast.error("Couldn't turn on push notifications. Try again in a moment.")
      return false
    } finally {
      setBusy(false)
    }
  }, [config, busy, setEnabled])

  const disable = useCallback(async () => {
    if (!config || busy) return false
    setBusy(true)
    try {
      // Best effort: the server-side token is what stops pushes, so clear that regardless.
      try {
        const sdk: MessagingSdk = await loadMessaging(config.firebase)
        await sdk.deleteToken()
      } catch {
        /* the browser may already have revoked it */
      }
      await clearFcmToken()
      setEnabled(false)
      toast.success('Push notifications are off for this device.')
      return true
    } catch {
      toast.error("Couldn't turn off push notifications. Try again.")
      return false
    } finally {
      setBusy(false)
    }
  }, [config, busy, setEnabled])

  return { state, busy, enable, disable }
}
