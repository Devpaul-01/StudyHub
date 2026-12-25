/**
 * The id the server gave this browser when it registered for push (`POST /student/profile/fcm-token`).
 * It lives in localStorage per account so the push settings can tell whether this device is on, and
 * so logout can switch off only this device and leave the person's other devices alone.
 */
const key = (userId: number) => `push-device:${userId}`

export function readPushDeviceId(userId: number | undefined): number | null {
  if (userId === undefined) return null
  try {
    const raw = localStorage.getItem(key(userId))
    const id = raw === null ? null : Number(JSON.parse(raw))
    return Number.isInteger(id) && (id as number) > 0 ? (id as number) : null
  } catch {
    return null
  }
}

export function writePushDeviceId(userId: number, id: number | null): void {
  try {
    if (id === null) localStorage.removeItem(key(userId))
    else localStorage.setItem(key(userId), JSON.stringify(id))
  } catch {
    /* storage unavailable: the device just reads as off next time */
  }
}
