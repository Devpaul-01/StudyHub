import { describe, expect, it } from 'vitest'
import { formatBytes, formatCompact, formatRelativeTime, parseServerDate } from './format'

describe('parseServerDate', () => {
  it('treats naive timestamps as UTC', () => {
    expect(parseServerDate('2026-12-14T09:30:00')?.toISOString()).toBe('2026-12-14T09:30:00.000Z')
    expect(parseServerDate('2026-12-14 09:30:00')?.toISOString()).toBe('2026-12-14T09:30:00.000Z')
  })
  it('respects explicit offsets', () => {
    expect(parseServerDate('2026-12-14T09:30:00+01:00')?.toISOString()).toBe('2026-12-14T08:30:00.000Z')
    expect(parseServerDate('2026-12-14T09:30:00Z')?.toISOString()).toBe('2026-12-14T09:30:00.000Z')
  })
  it('returns null for empty or invalid input', () => {
    expect(parseServerDate(null)).toBeNull()
    expect(parseServerDate('nope')).toBeNull()
  })
})

describe('formatRelativeTime', () => {
  const now = new Date('2026-12-14T12:00:00Z')
  it.each([
    ['2026-12-14T11:59:40', 'just now'],
    ['2026-12-14T11:55:00', '5 minutes ago'],
    ['2026-12-14T09:00:00', '3 hours ago'],
    ['2026-12-13T12:00:00', 'yesterday'],
  ])('%s → %s', (input, expected) => expect(formatRelativeTime(input, now)).toBe(expected))
})

it('formats bytes and compact numbers', () => {
  expect(formatBytes(512)).toBe('512 B')
  expect(formatBytes(1536)).toBe('1.5 KB')
  expect(formatBytes(25 * 1024 * 1024)).toBe('25 MB')
  expect(formatCompact(1200)).toBe('1.2K')
})
