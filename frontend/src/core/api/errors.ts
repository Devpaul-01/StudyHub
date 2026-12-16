/**
 * Every failure from the API client is an `ApiError`. Features branch on `kind`, never on raw
 * status codes or message text.
 */
export type ApiErrorKind =
  | 'network' // no response (offline, DNS, CORS failure, proxy down)
  | 'timeout' // the client's own timeout, or a 504 from the edge
  | 'aborted' // the caller cancelled the request
  | 'unauthenticated' // 401 and the session could not be refreshed
  | 'session_expired' // refresh failed: the user must sign in again
  | 'registration_incomplete' // 403 with code registration_incomplete
  | 'forbidden' // 403
  | 'not_found' // 404
  | 'conflict' // 409
  | 'validation' // 400/422 (the backend uses 400 for most business-rule failures)
  | 'payload_too_large' // 413
  | 'rate_limited' // 429
  | 'server' // 5xx, or a non-JSON error page
  | 'unknown'

export interface ApiErrorInit {
  kind: ApiErrorKind
  status?: number
  message: string
  code?: string
  fieldErrors?: Record<string, string>
  data?: unknown
  retryAfterSeconds?: number
}

export class ApiError extends Error {
  readonly kind: ApiErrorKind
  readonly status: number | undefined
  /** Safe to show to users. */
  override readonly message: string
  /** Machine code from the backend when it sends one (e.g. `registration_incomplete`). */
  readonly code: string | undefined
  /** Per-field messages for forms, keyed by the backend's field names. */
  readonly fieldErrors: Record<string, string>
  /** The backend's `data` hints on error responses (e.g. `{ redirect }`). */
  readonly data: unknown
  readonly retryAfterSeconds: number | undefined

  constructor(init: ApiErrorInit) {
    super(init.message)
    this.name = 'ApiError'
    this.kind = init.kind
    this.status = init.status
    this.message = init.message
    this.code = init.code
    this.fieldErrors = init.fieldErrors ?? {}
    this.data = init.data
    this.retryAfterSeconds = init.retryAfterSeconds
  }
}

export function isApiError(e: unknown): e is ApiError {
  return e instanceof ApiError
}

const GENERIC: Record<ApiErrorKind, string> = {
  network: 'We couldn’t reach the server. Check your connection and try again.',
  timeout: 'The server took too long to respond. Try again.',
  aborted: 'The request was cancelled.',
  unauthenticated: 'You need to sign in to continue.',
  session_expired: 'Your session has expired. Sign in again to continue.',
  registration_incomplete: 'Finish setting up your account to continue.',
  forbidden: 'You don’t have permission to do that.',
  not_found: 'We couldn’t find what you were looking for.',
  conflict: 'That conflicts with the current state. Refresh and try again.',
  validation: 'Some of the information isn’t valid. Check it and try again.',
  payload_too_large: 'That file or request is too large.',
  rate_limited: 'You’re doing that too often. Wait a moment and try again.',
  server: 'Something went wrong on our side. Try again in a moment.',
  unknown: 'Something went wrong. Try again.',
}

export function genericMessage(kind: ApiErrorKind) {
  return GENERIC[kind]
}

/** `errors` arrives as `{field: "msg" | ["msg"]}` or a list of strings, depending on the route. */
function readFieldErrors(raw: unknown): Record<string, string> {
  const out: Record<string, string> = {}
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    for (const [k, v] of Object.entries(raw)) {
      const first = Array.isArray(v) ? v[0] : v
      if (typeof first === 'string') out[k] = first
    }
  }
  return out
}

function kindFromStatus(status: number): ApiErrorKind {
  switch (status) {
    case 400:
    case 422:
      return 'validation'
    case 401:
      return 'unauthenticated'
    case 403:
      return 'forbidden'
    case 404:
      return 'not_found'
    case 409:
      return 'conflict'
    case 413:
      return 'payload_too_large'
    case 429:
      return 'rate_limited'
    case 504:
      return 'timeout'
    default:
      return status >= 500 ? 'server' : 'unknown'
  }
}

/** Build an ApiError from a failed HTTP response and its parsed body (if it was JSON). */
export function errorFromResponse(status: number, body: unknown, headers?: Headers): ApiError {
  const obj = body && typeof body === 'object' ? (body as Record<string, unknown>) : undefined
  const code = typeof obj?.code === 'string' ? obj.code : undefined
  let kind = kindFromStatus(status)
  if (status === 403 && code === 'registration_incomplete') kind = 'registration_incomplete'

  // Only trust the backend's wording for client errors. 5xx bodies can leak internals.
  const serverMessage = typeof obj?.message === 'string' && obj.message.trim() ? obj.message : undefined
  const message = serverMessage && status < 500 ? serverMessage : genericMessage(kind)

  const retryAfter = Number(headers?.get('retry-after'))
  return new ApiError({
    kind,
    status,
    message,
    code,
    fieldErrors: readFieldErrors(obj?.errors),
    data: obj?.data,
    retryAfterSeconds: Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter : undefined,
  })
}

/** Normalise anything thrown (including non-ApiErrors from library code) into an ApiError. */
export function toApiError(e: unknown): ApiError {
  if (isApiError(e)) return e
  if (e instanceof DOMException && e.name === 'AbortError') return new ApiError({ kind: 'aborted', message: GENERIC.aborted })
  if (e instanceof DOMException && e.name === 'TimeoutError') return new ApiError({ kind: 'timeout', message: GENERIC.timeout })
  return new ApiError({ kind: 'unknown', message: GENERIC.unknown })
}

/** Message to show a user for any thrown value. */
export function errorMessage(e: unknown): string {
  return toApiError(e).message
}
