import type { VercelConfig } from '@vercel/config/v1'

/**
 * Vercel project configuration (compiled to vercel.json by the Vercel CLI during build).
 *
 * The browser only ever calls `/api/*` on its own origin. This rewrite proxies those calls to the
 * Railway API, which makes the API's HttpOnly SameSite=Lax session cookies first-party to the
 * Vercel origin (Vercel and Railway default hostnames are different *sites*, so a direct
 * cross-site cookie would be blocked by Safari and by Chrome's third-party-cookie restrictions).
 *
 * Socket.IO, SSE streams and large uploads do NOT go through this proxy (120 s request limit, no
 * documented WebSocket support, request-body cap). They go straight to Railway with a
 * short-lived token: see VITE_DIRECT_API_ORIGIN.
 *
 * Required Vercel project environment variables (Production + Preview):
 *   API_ORIGIN               https://<service>.up.railway.app   (no trailing slash)   [build-time]
 *   VITE_DIRECT_API_ORIGIN   same value, exposed to the browser                       [build-time]
 */
const apiOrigin = (process.env.API_ORIGIN ?? '').replace(/\/+$/, '')
const isVercelBuild = process.env.VERCEL === '1'

if (isVercelBuild && !apiOrigin) {
  throw new Error('API_ORIGIN is not set. Add it to the Vercel project environment (e.g. https://studyhub-api.up.railway.app).')
}

// Push notifications load Firebase's SDK from Google's CDN (no npm dependency) and talk to its
// registration endpoints. Nothing else is opened up.
const firebaseScripts = 'https://www.gstatic.com'
const firebaseConnect = 'https://firebaseinstallations.googleapis.com https://fcmregistrations.googleapis.com https://fcm.googleapis.com'

// The browser may talk directly to the API origin for sockets, streams and uploads.
const connectSrc = ["'self'", apiOrigin, apiOrigin.replace(/^http/, 'ws'), firebaseConnect].filter(Boolean).join(' ')

const csp = [
  "default-src 'self'",
  `script-src 'self' ${firebaseScripts}`,
  "style-src 'self' 'unsafe-inline'", // sonner injects its stylesheet at runtime
  "img-src 'self' data: blob: https:", // avatars and post images come from Cloudinary / Google
  "font-src 'self' data:",
  `connect-src ${connectSrc}`,
  "media-src 'self' blob: https:",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join('; ')

// This uses the low-level `routes` format because only it supports request-header transforms
// (needed for X-Forwarded-Prefix), and `routes` cannot be combined with `rewrites`/`headers`.
export const config: VercelConfig = {
  framework: 'vite',
  buildCommand: 'npm run build',
  outputDirectory: 'dist',

  routes: [
    // Security headers on every response; `continue` lets later routes still match.
    {
      src: '/(.*)',
      headers: {
        'Content-Security-Policy': csp,
        'X-Content-Type-Options': 'nosniff',
        'Referrer-Policy': 'strict-origin-when-cross-origin',
        'X-Frame-Options': 'DENY',
        'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
      },
      continue: true,
    },
    // Hashed build assets never change.
    { src: '/assets/(.*)', headers: { 'Cache-Control': 'public, max-age=31536000, immutable' }, continue: true },
    // The push service worker must always be revalidated so a fix reaches every browser.
    { src: '/firebase-messaging-sw.js', headers: { 'Cache-Control': 'no-cache' }, continue: true },
    // The API proxy. Responses are per-user: never cacheable by the CDN or the browser.
    {
      src: '/api/(.*)',
      dest: `${apiOrigin || 'http://localhost:5001'}/$1`,
      headers: { 'Cache-Control': 'private, no-store' },
      transforms: [
        {
          // Lets the API build external URLs (OAuth redirect URIs) under /api. See ProxyFix(x_prefix=1).
          type: 'request.headers',
          op: 'set',
          target: { key: 'x-forwarded-prefix' },
          args: '/api',
        },
      ],
    },
    // Static files first, then the SPA shell for every other path (client-side routing).
    { handle: 'filesystem' },
    { src: '/(.*)', dest: '/index.html' },
  ],
}
