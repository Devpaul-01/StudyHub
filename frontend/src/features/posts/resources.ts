import { buildUrl } from '@/core/api/client'

/**
 * Attachment URLs come from the database. The server only accepts https URLs on its allowed hosts
 * or `/static/` paths, but legacy rows predate that, so the link is checked again here: anything
 * else (a `javascript:` URL, a data URI) is not rendered as a link.
 */
export function safeResourceUrl(url: unknown): string | null {
  if (typeof url !== 'string' || url.length === 0) return null
  if (url.startsWith('/static/') && !url.includes('..') && !url.includes('//')) return buildUrl(url, 'proxy').pathname
  try {
    const parsed = new URL(url)
    return parsed.protocol === 'https:' ? parsed.toString() : null
  } catch {
    return null
  }
}
