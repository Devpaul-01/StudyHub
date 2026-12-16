import { env } from '@/core/config/env'
import { CSRF_HEADER, readCsrfToken } from './csrf'
import { ApiError, errorFromResponse, genericMessage, toApiError } from './errors'
import { getApiClientHooks } from './hooks'
import { getStreamToken, hasDirectOrigin, invalidateStreamToken } from './stream-token'

export type QueryValue = string | number | boolean | null | undefined | readonly (string | number | boolean)[]
export type Transport = 'proxy' | 'direct'

export interface RequestOptions {
  /** Appended as a query string. `undefined`/`null` are skipped, arrays repeat the key. */
  query?: Record<string, QueryValue>
  /** Objects/arrays are sent as JSON; `FormData`, `Blob` and strings are passed through. */
  body?: unknown
  headers?: Record<string, string>
  /** Cancel the request (TanStack Query passes its signal here). */
  signal?: AbortSignal
  /** Default 30 s. Streams and uploads override it. */
  timeoutMs?: number
  /** Retries on network errors and 502/503/504. Default: 2 for GET/HEAD, 0 otherwise. Only enable on idempotent writes. */
  retries?: number
  /** `true` generates a UUID; a string uses that value. Sent as `Idempotency-Key`. */
  idempotencyKey?: boolean | string
  /** `proxy` (default): same-origin `/api` with cookie auth. `direct`: Railway origin with a stream token. */
  transport?: Transport
  /** Do not attempt a silent session refresh on 401. Used by the auth endpoints themselves. */
  skipAuthRefresh?: boolean
  /** How to read a successful body. Default `json`. */
  responseType?: 'json' | 'blob' | 'text'
}

export interface ApiResult<TData, TBody = unknown> {
  /** The envelope's `data`, or `undefined` when the backend omitted it. */
  data: TData | undefined
  message: string | undefined
  /** The full parsed body, for routes with top-level extras (`has_more`, `next_cursor`, `total`…). */
  body: TBody
  response: Response
}

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS'])
const RETRYABLE_STATUS = new Set([502, 503, 504])
const DEFAULT_TIMEOUT_MS = 30_000

export function buildUrl(path: string, transport: Transport, query?: RequestOptions['query']): URL {
  const direct = transport === 'direct' && hasDirectOrigin()
  const base = direct ? env.VITE_DIRECT_API_ORIGIN : `${window.location.origin}${env.VITE_API_BASE_PATH}`
  const url = new URL(`${base}${path.startsWith('/') ? path : `/${path}`}`)
  if (query) {
    for (const [key, value] of Object.entries(query)) {
      if (value === undefined || value === null) continue
      if (Array.isArray(value)) for (const v of value) url.searchParams.append(key, String(v))
      else url.searchParams.append(key, String(value))
    }
  }
  return url
}

function combineSignals(user: AbortSignal | undefined, timeoutMs: number): AbortSignal {
  const timeout = AbortSignal.timeout(timeoutMs)
  return user ? AbortSignal.any([user, timeout]) : timeout
}

const sleep = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    const id = setTimeout(resolve, ms)
    signal?.addEventListener('abort', () => {
      clearTimeout(id)
      reject(signal.reason)
    }, { once: true })
  })

function backoffMs(attempt: number) {
  // 300 ms, 900 ms … with ±25% jitter so tabs don't retry in lockstep.
  return 300 * 3 ** attempt * (0.75 + Math.random() * 0.5)
}

async function readBody(response: Response): Promise<unknown> {
  const text = await response.text()
  if (!text) return undefined
  try {
    return JSON.parse(text)
  } catch {
    return undefined // an HTML error page from the edge, etc.
  }
}

interface InternalState {
  authRetried: boolean
  attempt: number
}

async function send(method: string, path: string, opts: RequestOptions, state: InternalState): Promise<ApiResult<unknown>> {
  const transport = opts.transport ?? 'proxy'
  const direct = transport === 'direct' && hasDirectOrigin()
  const url = buildUrl(path, transport, opts.query)
  const maxRetries = opts.retries ?? (SAFE_METHODS.has(method) ? 2 : 0)

  const headers = new Headers({ Accept: 'application/json', ...opts.headers })
  let body: BodyInit | undefined
  if (opts.body !== undefined && opts.body !== null) {
    if (opts.body instanceof FormData || opts.body instanceof Blob || typeof opts.body === 'string') {
      body = opts.body as BodyInit // the browser sets the multipart boundary itself
    } else {
      body = JSON.stringify(opts.body)
      headers.set('Content-Type', 'application/json')
    }
  }
  if (opts.idempotencyKey) {
    headers.set('Idempotency-Key', typeof opts.idempotencyKey === 'string' ? opts.idempotencyKey : crypto.randomUUID())
  }
  if (direct) {
    headers.set('Authorization', `Bearer ${await getStreamToken()}`)
  } else if (!SAFE_METHODS.has(method)) {
    const csrf = readCsrfToken()
    if (csrf) headers.set(CSRF_HEADER, csrf)
  }

  const signal = combineSignals(opts.signal, opts.timeoutMs ?? DEFAULT_TIMEOUT_MS)

  let response: Response
  try {
    response = await fetch(url, {
      method,
      headers,
      body,
      signal,
      // Same-origin proxy: the browser attaches the first-party cookies. Direct: bearer only, no cookies.
      credentials: direct ? 'omit' : 'same-origin',
    })
  } catch {
    if (opts.signal?.aborted) throw toApiError(new DOMException('Aborted', 'AbortError'))
    if (signal.aborted) throw toApiError(new DOMException('Timeout', 'TimeoutError'))
    if (state.attempt < maxRetries) {
      state.attempt += 1
      await sleep(backoffMs(state.attempt - 1), opts.signal)
      return send(method, path, opts, state)
    }
    throw new ApiError({ kind: 'network', message: genericMessage('network') })
  }

  if (response.ok) {
    if (opts.responseType === 'blob') return { data: (await response.blob()) as never, message: undefined, body: undefined, response }
    if (opts.responseType === 'text') return { data: (await response.text()) as never, message: undefined, body: undefined, response }
    const parsed = (await readBody(response)) as Record<string, unknown> | undefined
    return {
      data: parsed?.data as never,
      message: typeof parsed?.message === 'string' ? parsed.message : undefined,
      body: parsed,
      response,
    }
  }

  if (RETRYABLE_STATUS.has(response.status) && state.attempt < maxRetries) {
    state.attempt += 1
    await sleep(backoffMs(state.attempt - 1), opts.signal)
    return send(method, path, opts, state)
  }

  if (response.status === 401 && !state.authRetried) {
    if (direct) {
      // The stream token expired or was revoked: mint a fresh one from the session and retry once.
      state.authRetried = true
      invalidateStreamToken()
      return send(method, path, opts, state)
    }
    if (!opts.skipAuthRefresh) {
      state.authRetried = true
      const hooks = getApiClientHooks()
      if (await hooks.refreshSession()) return send(method, path, opts, state)
      hooks.onSessionExpired()
      throw new ApiError({ kind: 'session_expired', status: 401, message: genericMessage('session_expired') })
    }
  }

  throw errorFromResponse(response.status, await readBody(response), response.headers)
}

/** Low-level entry point. Prefer the `api.*` helpers below. */
export function request<TData = unknown, TBody = unknown>(method: string, path: string, opts: RequestOptions = {}) {
  return send(method.toUpperCase(), path, opts, { authRetried: false, attempt: 0 }) as Promise<ApiResult<TData, TBody>>
}

type BodyOptions = Omit<RequestOptions, 'body'>

/**
 * The one HTTP client for the whole app. Paths are the backend's own (`/student/posts/feed`); the
 * client adds the base path, cookies, CSRF header, timeouts and error normalisation.
 *
 * - `api.get<T>()` etc. resolve to the envelope's `data` typed as `T`.
 * - `api.raw.get<TBody>()` etc. resolve to the entire JSON body, for routes with top-level extras.
 */
export const api = {
  get: async <T>(path: string, opts?: RequestOptions) => (await request<T>('GET', path, opts)).data as T,
  post: async <T>(path: string, body?: unknown, opts?: BodyOptions) => (await request<T>('POST', path, { ...opts, body })).data as T,
  put: async <T>(path: string, body?: unknown, opts?: BodyOptions) => (await request<T>('PUT', path, { ...opts, body })).data as T,
  patch: async <T>(path: string, body?: unknown, opts?: BodyOptions) => (await request<T>('PATCH', path, { ...opts, body })).data as T,
  delete: async <T>(path: string, opts?: RequestOptions) => (await request<T>('DELETE', path, opts)).data as T,

  raw: {
    get: async <TBody>(path: string, opts?: RequestOptions) => (await request<unknown, TBody>('GET', path, opts)).body,
    post: async <TBody>(path: string, body?: unknown, opts?: BodyOptions) => (await request<unknown, TBody>('POST', path, { ...opts, body })).body,
    put: async <TBody>(path: string, body?: unknown, opts?: BodyOptions) => (await request<unknown, TBody>('PUT', path, { ...opts, body })).body,
    patch: async <TBody>(path: string, body?: unknown, opts?: BodyOptions) => (await request<unknown, TBody>('PATCH', path, { ...opts, body })).body,
    delete: async <TBody>(path: string, opts?: RequestOptions) => (await request<unknown, TBody>('DELETE', path, opts)).body,
  },
}
