/**
 * A notification's `link` is data from the server, so only same-origin app paths are followed.
 * The server still writes the old `/student/...` URLs; the legacy redirects declared by each
 * feature (posts, profile, threads, connections) carry them to the right SPA page.
 */
export function safeAppLink(link: string | null | undefined): string | null {
  if (!link || !link.startsWith('/') || link.startsWith('//') || link.includes('\\')) return null
  return link
}
