import { env } from '@/core/config/env'
import { request } from './client'

/**
 * Socket.IO, SSE and large uploads go straight to Railway (the Vercel proxy has a 120 s
 * limit and no documented WebSocket support), where the first-party session cookie does not
 * exist: Vercel and Railway default hostnames are different sites. Those calls instead carry a
 * short-lived bearer token minted from the proxied, cookie-authenticated session.
 */
interface StreamTokenResponse {
  token: string
  expires_in: number
}

let cached: { token: string; expiresAt: number } | null = null
let inflight: Promise<string> | null = null

const SKEW_MS = 30_000

export function invalidateStreamToken() {
  cached = null
}

export function hasDirectOrigin() {
  return env.VITE_DIRECT_API_ORIGIN !== ''
}

/** Returns a valid stream token, minting a new one when the cached one is about to expire. */
export async function getStreamToken(): Promise<string> {
  if (cached && cached.expiresAt - SKEW_MS > Date.now()) return cached.token
  inflight ??= request<StreamTokenResponse>('POST', '/student/auth/stream-token', { transport: 'proxy' })
    .then(({ data }) => {
      const t = data as StreamTokenResponse
      cached = { token: t.token, expiresAt: Date.now() + t.expires_in * 1000 }
      return t.token
    })
    .finally(() => {
      inflight = null
    })
  return inflight
}
