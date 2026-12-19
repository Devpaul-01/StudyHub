import { parseServerDate } from '@/lib/format'

const pad = (n: number) => String(n).padStart(2, '0')

/** Server date (naive UTC) -> the value a `datetime-local` input expects, in the viewer's zone. */
export function toLocalInput(value: string | null | undefined): string {
  const d = parseServerDate(value)
  if (!d) return ''
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`
}

/** `datetime-local` value (viewer's zone) -> an ISO 8601 UTC string the backend accepts. */
export function fromLocalInput(value: string): string {
  return new Date(value).toISOString()
}
