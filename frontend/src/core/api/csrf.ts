const CSRF_COOKIE = 'csrf_token'

/** The backend sets a JS-readable `csrf_token` cookie; unsafe requests echo it in `X-CSRF-Token`. */
export function readCsrfToken(): string | undefined {
  if (typeof document === 'undefined') return undefined
  for (const part of document.cookie.split(';')) {
    const [name, ...rest] = part.trim().split('=')
    if (name === CSRF_COOKIE) return decodeURIComponent(rest.join('='))
  }
  return undefined
}

export const CSRF_HEADER = 'X-CSRF-Token'
