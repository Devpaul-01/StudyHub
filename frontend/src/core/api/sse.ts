import { ApiError, errorFromResponse, genericMessage, toApiError } from './errors'
import { buildUrl, type RequestOptions } from './client'
import { getStreamToken, hasDirectOrigin, invalidateStreamToken } from './stream-token'
import { CSRF_HEADER, readCsrfToken } from './csrf'

export interface SseEvent {
  /** The `event:` field, or `message` when absent. */
  event: string
  /** The joined `data:` lines (usually JSON: use `JSON.parse`). */
  data: string
  id?: string
}

/**
 * Incremental parser for the `text/event-stream` wire format. Feed it decoded text chunks as they
 * arrive; it returns the events completed so far and keeps the unfinished tail for the next chunk.
 */
export class SseParser {
  private buffer = ''
  private event = ''
  private data: string[] = []
  private id: string | undefined

  push(chunk: string): SseEvent[] {
    this.buffer += chunk
    const out: SseEvent[] = []
    let idx: number
    while ((idx = this.buffer.search(/\r\n|\n|\r/)) !== -1) {
      const line = this.buffer.slice(0, idx)
      const sepLen = this.buffer.startsWith('\r\n', idx) ? 2 : 1
      this.buffer = this.buffer.slice(idx + sepLen)
      if (line === '') {
        if (this.data.length) out.push({ event: this.event || 'message', data: this.data.join('\n'), id: this.id })
        this.event = ''
        this.data = []
        continue
      }
      if (line.startsWith(':')) continue // comment / keep-alive
      const colon = line.indexOf(':')
      const field = colon === -1 ? line : line.slice(0, colon)
      let value = colon === -1 ? '' : line.slice(colon + 1)
      if (value.startsWith(' ')) value = value.slice(1)
      if (field === 'event') this.event = value
      else if (field === 'data') this.data.push(value)
      else if (field === 'id') this.id = value
    }
    return out
  }
}

export interface StreamOptions extends Pick<RequestOptions, 'query' | 'headers' | 'signal' | 'idempotencyKey'> {
  method?: 'GET' | 'POST'
  body?: unknown
}

/**
 * Open a server-sent-event stream (Learnora chat, post refinement, connection overview).
 * Goes direct to Railway with a stream token. Abort with `signal` (e.g. a "Stop" button).
 *
 *     for await (const ev of api.stream('/student/learnora/api/chat', { body })) { … }
 */
export async function* stream(path: string, opts: StreamOptions = {}): AsyncGenerator<SseEvent, void, void> {
  const method = opts.method ?? 'POST'
  const direct = hasDirectOrigin()
  const url = buildUrl(path, 'direct', opts.query)

  const headers = new Headers({ Accept: 'text/event-stream', ...opts.headers })
  let body: BodyInit | undefined
  if (opts.body !== undefined) {
    if (opts.body instanceof FormData) body = opts.body
    else {
      body = JSON.stringify(opts.body)
      headers.set('Content-Type', 'application/json')
    }
  }
  if (opts.idempotencyKey) headers.set('Idempotency-Key', typeof opts.idempotencyKey === 'string' ? opts.idempotencyKey : crypto.randomUUID())

  async function open(): Promise<Response> {
    if (direct) headers.set('Authorization', `Bearer ${await getStreamToken()}`)
    else if (method !== 'GET') {
      const csrf = readCsrfToken()
      if (csrf) headers.set(CSRF_HEADER, csrf)
    }
    return fetch(url, { method, headers, body, signal: opts.signal, credentials: direct ? 'omit' : 'same-origin' })
  }

  let response: Response
  try {
    response = await open()
    if (response.status === 401 && direct) {
      invalidateStreamToken()
      response = await open()
    }
  } catch {
    if (opts.signal?.aborted) throw toApiError(new DOMException('Aborted', 'AbortError'))
    throw new ApiError({ kind: 'network', message: genericMessage('network') })
  }

  if (!response.ok) {
    let parsed: unknown
    try {
      parsed = await response.json()
    } catch {
      parsed = undefined
    }
    throw errorFromResponse(response.status, parsed, response.headers)
  }
  if (!response.body) throw new ApiError({ kind: 'server', message: genericMessage('server') })

  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader()
  const parser = new SseParser()
  try {
    for (;;) {
      const { value, done } = await reader.read()
      if (done) return
      for (const ev of parser.push(value)) yield ev
    }
  } catch {
    if (opts.signal?.aborted) throw toApiError(new DOMException('Aborted', 'AbortError'))
    throw new ApiError({ kind: 'network', message: genericMessage('network') })
  } finally {
    reader.releaseLock?.()
  }
}
