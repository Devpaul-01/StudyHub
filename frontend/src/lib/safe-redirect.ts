/**
 * Validate a post-login redirect target taken from the URL (`?next=`). Only same-origin absolute
 * paths are allowed, which blocks open redirects such as `//evil.example` or `https://evil.example`.
 */
export function safeRedirectPath(next: string | null | undefined, fallback = '/'): string {
  if (!next || !next.startsWith('/') || next.startsWith('//') || next.startsWith('/\\')) return fallback
  try {
    const url = new URL(next, 'http://placeholder.invalid')
    if (url.origin !== 'http://placeholder.invalid') return fallback
    return url.pathname + url.search + url.hash
  } catch {
    return fallback
  }
}
