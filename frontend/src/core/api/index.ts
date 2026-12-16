/**
 * Public surface of the API layer. Feature code imports from `@/core/api`, never from the
 * individual files, and never calls `fetch` or `XMLHttpRequest` directly.
 */
import { api as http } from './client'
import { stream } from './sse'
import { upload } from './upload'

export const api = { ...http, stream, upload }

export { request, buildUrl } from './client'
export type { ApiResult, RequestOptions, QueryValue, Transport } from './client'
export { ApiError, isApiError, toApiError, errorMessage, type ApiErrorKind } from './errors'
export type { ApiEnvelope, CursorPage, OffsetPage, ServerTimestamp } from './envelope'
export { configureApiClient } from './hooks'
export { SseParser, type SseEvent } from './sse'
export type { UploadOptions } from './upload'
export { getStreamToken, hasDirectOrigin } from './stream-token'
