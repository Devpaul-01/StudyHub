import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useCallback, useEffect, useState } from 'react'
import { toast } from 'sonner'
import { useCurrentUser } from '@/core/auth/use-auth'
import { readPushDeviceId, writePushDeviceId } from '@/lib/push-device'
import { listPushDevices, pushDevicesKey, registerPushDevice, removePushDevice } from '../api'
import { loadMessaging } from '../firebase-sdk'
import { browserSupportsPush, buildPushConfig, describeThisDevice, serviceWorkerUrl } from '../push'

/**
 * - `unconfigured`: no Firebase config in this build, so the opt-in is hidden.
 * - `unsupported`: this browser has no service workers or Push API (e.g. iOS Safari outside a home-screen app).
 * - `blocked`: the browser permission is "denied"; only the person can undo that in browser settings.
 * - `off` / `on`: this device is not / is registered for push.
 */
export type PushState = 'unconfigured' | 'unsupported' | 'blocked' | 'off' | 'on'

export function usePush() {
  const me = useCurrentUser()
  const qc = useQueryClient()
  const config = buildPushConfig()
  const supported = browserSupportsPush()
  const [deviceId, setDeviceId] = useState<number | null>(() => readPushDeviceId(me.id))
  const [denied, setDenied] = useState(() => supported && Notification.permission === 'denied')
  const [busy, setBusy] = useState(false)

  // This device is "on" only if the server still has it: it is gone after logout elsewhere or a
  // "turn off everywhere". Nothing is asked until this browser has registered at least once.
  const devices = useQuery({ queryKey: pushDevicesKey(), queryFn: ({ signal }) => listPushDevices(signal), enabled: !!config && supported && deviceId !== null, staleTime: 60_000 })
  const registered = deviceId !== null && !!devices.data?.some((d) => d.id === deviceId)

  // Forget a device the server has dropped. The state below already reads "off" from `registered`.
  useEffect(() => {
    if (deviceId !== null && devices.isSuccess && !registered) writePushDeviceId(me.id, null)
  }, [deviceId, devices.isSuccess, registered, me.id])

  const state: PushState = !config
    ? 'unconfigured'
    : !supported
      ? 'unsupported'
      : denied || Notification.permission === 'denied'
        ? 'blocked'
        : deviceId !== null && Notification.permission === 'granted' && (devices.isPending || registered)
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
      const saved = await registerPushDevice(token, describeThisDevice())
      writePushDeviceId(me.id, saved.device_id)
      setDeviceId(saved.device_id)
      await qc.invalidateQueries({ queryKey: pushDevicesKey() })
      toast.success('Push notifications are on for this device.')
      return true
    } catch {
      toast.error("Couldn't turn on push notifications. Try again in a moment.")
      return false
    } finally {
      setBusy(false)
    }
  }, [config, busy, me.id, qc])

  const disable = useCallback(async () => {
    if (!config || busy || deviceId === null) return false
    setBusy(true)
    try {
      // Best effort: removing the server-side device is what stops pushes, so do that regardless.
      try {
        const sdk = await loadMessaging(config.firebase)
        await sdk.deleteToken()
      } catch {
        /* the browser may already have revoked it */
      }
      await removePushDevice(deviceId)
      writePushDeviceId(me.id, null)
      setDeviceId(null)
      await qc.invalidateQueries({ queryKey: pushDevicesKey() })
      toast.success('Push notifications are off for this device.')
      return true
    } catch {
      toast.error("Couldn't turn off push notifications. Try again.")
      return false
    } finally {
      setBusy(false)
    }
  }, [config, busy, deviceId, me.id, qc])

  return { state, busy, enable, disable }
}
