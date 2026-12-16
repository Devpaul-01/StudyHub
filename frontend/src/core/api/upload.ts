import { ApiError, errorFromResponse, genericMessage, toApiError } from './errors'
import { buildUrl, type QueryValue } from './client'
import { getStreamToken, hasDirectOrigin, invalidateStreamToken } from './stream-token'
import { CSRF_HEADER, readCsrfToken } from './csrf'

export interface UploadOptions {
  /** Upload progress, 0–1. Fires only while the browser knows the total size. */
  onProgress?: (fraction: number) => void
  signal?: AbortSignal
  query?: Record<string, QueryValue>
  method?: 'POST' | 'PUT' | 'PATCH'
  /** Default 5 minutes. */
  timeoutMs?: number
}

/**
 * Multipart upload with progress and cancellation (fetch cannot report upload progress, so this
 * uses XHR). Goes direct to Railway with a stream token because the Vercel proxy caps request
 * bodies. Resolves to the envelope's `data`.
 */
export async function upload<TData = unknown>(path: string, form: FormData, opts: UploadOptions = {}): Promise<TData> {
  const direct = hasDirectOrigin()
  const method = opts.method ?? 'POST'
  const url = buildUrl(path, 'direct', opts.query).toString()

  const attempt = async (): Promise<{ status: number; body: unknown; headers: Headers }> => {
    const token = direct ? await getStreamToken() : undefined
    return new Promise((resolve, reject) => {
      const xhr = new XMLHttpRequest()
      xhr.open(method, url)
      xhr.timeout = opts.timeoutMs ?? 300_000
      xhr.responseType = 'text'
      xhr.withCredentials = !direct
      xhr.setRequestHeader('Accept', 'application/json')
      if (token) xhr.setRequestHeader('Authorization', `Bearer ${token}`)
      else {
        const csrf = readCsrfToken()
        if (csrf) xhr.setRequestHeader(CSRF_HEADER, csrf)
      }
      xhr.upload.onprogress = (e) => {
        if (e.lengthComputable) opts.onProgress?.(e.loaded / e.total)
      }
      xhr.onload = () => {
        let body: unknown
        try {
          body = xhr.responseText ? JSON.parse(xhr.responseText) : undefined
        } catch {
          body = undefined
        }
        const headers = new Headers()
        const retryAfter = xhr.getResponseHeader('retry-after')
        if (retryAfter) headers.set('retry-after', retryAfter)
        resolve({ status: xhr.status, body, headers })
      }
      xhr.onerror = () => reject(new ApiError({ kind: 'network', message: genericMessage('network') }))
      xhr.ontimeout = () => reject(toApiError(new DOMException('Timeout', 'TimeoutError')))
      xhr.onabort = () => reject(toApiError(new DOMException('Aborted', 'AbortError')))
      opts.signal?.addEventListener('abort', () => xhr.abort(), { once: true })
      if (opts.signal?.aborted) return xhr.abort()
      xhr.send(form)
    })
  }

  let result = await attempt()
  if (result.status === 401 && direct) {
    invalidateStreamToken()
    result = await attempt()
  }
  if (result.status < 200 || result.status >= 300) throw errorFromResponse(result.status, result.body, result.headers)
  opts.onProgress?.(1)
  return (result.body as { data?: TData } | undefined)?.data as TData
}
