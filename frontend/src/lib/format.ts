/**
 * Formatting helpers. The backend sends NAIVE UTC timestamps ("2026-12-14T09:30:00", no offset);
 * `new Date()` would read those as local time and be wrong by the user's UTC offset. Always go
 * through `parseServerDate`.
 */
export function parseServerDate(value: string | null | undefined): Date | null {
  if (!value) return null
  const hasZone = /(?:Z|[+-]\d{2}:?\d{2})$/.test(value)
  const d = new Date(hasZone ? value : `${value.replace(' ', 'T')}Z`)
  return Number.isNaN(d.getTime()) ? null : d
}

const LOCALE = undefined // the user's browser locale

export function formatDate(value: string | Date | null | undefined, options: Intl.DateTimeFormatOptions = { dateStyle: 'medium' }): string {
  const d = typeof value === 'string' || value == null ? parseServerDate(value) : value
  return d ? new Intl.DateTimeFormat(LOCALE, options).format(d) : ''
}

export function formatDateTime(value: string | Date | null | undefined): string {
  return formatDate(value, { dateStyle: 'medium', timeStyle: 'short' })
}

const UNITS: [Intl.RelativeTimeFormatUnit, number][] = [
  ['year', 31_536_000], ['month', 2_592_000], ['week', 604_800], ['day', 86_400], ['hour', 3_600], ['minute', 60],
]

/** "5 minutes ago", "in 2 days". Falls back to "just now" under a minute. */
export function formatRelativeTime(value: string | Date | null | undefined, now: Date = new Date()): string {
  const d = typeof value === 'string' || value == null ? parseServerDate(value) : value
  if (!d) return ''
  const seconds = Math.round((d.getTime() - now.getTime()) / 1000)
  const abs = Math.abs(seconds)
  if (abs < 60) return 'just now'
  const rtf = new Intl.RelativeTimeFormat(LOCALE, { numeric: 'auto' })
  for (const [unit, size] of UNITS) {
    if (abs >= size) return rtf.format(Math.trunc(seconds / size), unit)
  }
  return 'just now'
}

export function formatNumber(n: number): string {
  return new Intl.NumberFormat(LOCALE).format(n)
}

/** 1.2K, 3.4M: for counters in tight spaces. */
export function formatCompact(n: number): string {
  return new Intl.NumberFormat(LOCALE, { notation: 'compact', maximumFractionDigits: 1 }).format(n)
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  const units = ['KB', 'MB', 'GB']
  let value = bytes / 1024
  let i = 0
  while (value >= 1024 && i < units.length - 1) {
    value /= 1024
    i += 1
  }
  return `${value >= 10 ? Math.round(value) : value.toFixed(1)} ${units[i]}`
}
