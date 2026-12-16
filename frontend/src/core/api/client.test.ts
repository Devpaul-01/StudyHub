import { http, HttpResponse } from 'msw'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { API, server } from '@/test/server'
import { api, configureApiClient, isApiError } from '@/core/api'

const refreshSession = vi.fn<() => Promise<boolean>>()
const onSessionExpired = vi.fn()

beforeEach(() => {
  refreshSession.mockReset()
  onSessionExpired.mockReset()
  configureApiClient({ refreshSession, onSessionExpired })
  document.cookie = 'csrf_token=; max-age=0'
})

describe('responses', () => {
  it('unwraps the envelope data', async () => {
    server.use(http.get(`${API}/student/ping`, () => HttpResponse.json({ status: 'success', data: { n: 1 } })))
    expect(await api.get<{ n: number }>('/student/ping')).toEqual({ n: 1 })
  })

  it('returns undefined data when the backend omits it', async () => {
    server.use(http.post(`${API}/student/thing`, () => HttpResponse.json({ status: 'success', message: 'done' })))
    expect(await api.post('/student/thing', {})).toBeUndefined()
  })

  it('exposes top-level extras through api.raw', async () => {
    server.use(http.get(`${API}/student/list`, () => HttpResponse.json({ status: 'success', data: { items: [] }, has_more: true, next_cursor: 'abc' })))
    const body = await api.raw.get<{ has_more: boolean; next_cursor: string }>('/student/list')
    expect(body.has_more).toBe(true)
    expect(body.next_cursor).toBe('abc')
  })

  it('serialises query params, skipping empty values and repeating arrays', async () => {
    let seen = ''
    server.use(http.get(`${API}/student/q`, ({ request }) => {
      seen = new URL(request.url).search
      return HttpResponse.json({ status: 'success' })
    }))
    await api.get('/student/q', { query: { a: 1, b: undefined, c: null, d: ['x', 'y'], e: false } })
    expect(seen).toBe('?a=1&d=x&d=y&e=false')
  })
})

describe('request headers', () => {
  it('sends JSON bodies with a content type and the CSRF header on unsafe methods', async () => {
    document.cookie = 'csrf_token=tok123'
    let headers: Headers | undefined
    let payload: unknown
    server.use(http.post(`${API}/student/x`, async ({ request }) => {
      headers = request.headers
      payload = await request.json()
      return HttpResponse.json({ status: 'success' })
    }))
    await api.post('/student/x', { hello: 'world' })
    expect(headers?.get('x-csrf-token')).toBe('tok123')
    expect(headers?.get('content-type')).toBe('application/json')
    expect(payload).toEqual({ hello: 'world' })
  })

  it('does not send the CSRF header on GET', async () => {
    document.cookie = 'csrf_token=tok123'
    let headers: Headers | undefined
    server.use(http.get(`${API}/student/x`, ({ request }) => {
      headers = request.headers
      return HttpResponse.json({ status: 'success' })
    }))
    await api.get('/student/x')
    expect(headers?.get('x-csrf-token')).toBeNull()
  })

  it('adds an Idempotency-Key when asked', async () => {
    let key: string | null = null
    server.use(http.post(`${API}/student/posts`, ({ request }) => {
      key = request.headers.get('idempotency-key')
      return HttpResponse.json({ status: 'success' })
    }))
    await api.post('/student/posts', {}, { idempotencyKey: true })
    expect(key).toMatch(/^[0-9a-f-]{36}$/)
  })

  it('passes FormData through untouched so the browser sets the multipart boundary', async () => {
    // jsdom's FormData is not undici's, so assert on the fetch call instead of a real round trip.
    const spy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(JSON.stringify({ status: 'success' }), { status: 200 }))
    const fd = new FormData()
    fd.append('file', new Blob(['x']), 'x.txt')
    await api.post('/student/f', fd)
    const init = spy.mock.calls[0]![1]!
    expect(init.body).toBe(fd)
    expect((init.headers as Headers).has('content-type')).toBe(false)
  })
})

describe('error normalisation', () => {
  it.each([
    [400, 'validation'],
    [403, 'forbidden'],
    [404, 'not_found'],
    [409, 'conflict'],
    [413, 'payload_too_large'],
    [429, 'rate_limited'],
    [500, 'server'],
  ])('maps HTTP %i to kind %s', async (status, kind) => {
    server.use(http.post(`${API}/student/e`, () => HttpResponse.json({ status: 'error', message: 'Nope' }, { status })))
    const err = await api.post('/student/e', {}).catch((e: unknown) => e)
    expect(isApiError(err) && err.kind).toBe(kind)
  })

  it('keeps the backend message for client errors but not for 5xx', async () => {
    server.use(
      http.post(`${API}/student/a`, () => HttpResponse.json({ status: 'error', message: 'Invalid credentials' }, { status: 400 })),
      http.post(`${API}/student/b`, () => HttpResponse.json({ status: 'error', message: 'psycopg2.OperationalError: …' }, { status: 500 })),
    )
    expect(await api.post('/student/a', {}).catch((e: Error) => e.message)).toBe('Invalid credentials')
    expect(await api.post('/student/b', {}).catch((e: Error) => e.message)).not.toContain('psycopg2')
  })

  it('exposes field errors, codes and redirect hints', async () => {
    server.use(http.post(`${API}/student/c`, () => HttpResponse.json({
      status: 'error', message: 'Please complete your registration to continue.', code: 'registration_incomplete',
      errors: { username: ['Taken', 'Other'] }, data: { redirect: '/onboard' },
    }, { status: 403 })))
    const err = await api.post('/student/c', {}).catch((e: unknown) => e)
    if (!isApiError(err)) throw new Error('expected ApiError')
    expect(err.kind).toBe('registration_incomplete')
    expect(err.fieldErrors).toEqual({ username: 'Taken' })
    expect(err.data).toEqual({ redirect: '/onboard' })
  })

  it('handles a non-JSON error page from the edge', async () => {
    server.use(http.get(`${API}/student/h`, () => new HttpResponse('<html>Bad gateway</html>', { status: 502 })))
    const err = await api.get('/student/h', { retries: 0 }).catch((e: unknown) => e)
    expect(isApiError(err) && err.kind).toBe('server')
  })

  it('reports network failures', async () => {
    server.use(http.get(`${API}/student/n`, () => HttpResponse.error()))
    const err = await api.get('/student/n', { retries: 0 }).catch((e: unknown) => e)
    expect(isApiError(err) && err.kind).toBe('network')
  })

  it('reports caller cancellation as aborted', async () => {
    server.use(http.get(`${API}/student/slow`, async () => {
      await new Promise((r) => setTimeout(r, 200))
      return HttpResponse.json({ status: 'success' })
    }))
    const ctl = new AbortController()
    const p = api.get('/student/slow', { signal: ctl.signal }).catch((e: unknown) => e)
    ctl.abort()
    const err = await p
    expect(isApiError(err) && err.kind).toBe('aborted')
  })

  it('times out', async () => {
    server.use(http.get(`${API}/student/slow`, async () => {
      await new Promise((r) => setTimeout(r, 300))
      return HttpResponse.json({ status: 'success' })
    }))
    const err = await api.get('/student/slow', { timeoutMs: 30 }).catch((e: unknown) => e)
    expect(isApiError(err) && err.kind).toBe('timeout')
  })
})

describe('retries', () => {
  it('retries GET on 503 and succeeds', async () => {
    let calls = 0
    server.use(http.get(`${API}/student/r`, () => {
      calls += 1
      return calls < 2 ? new HttpResponse(null, { status: 503 }) : HttpResponse.json({ status: 'success', data: { ok: true } })
    }))
    expect(await api.get('/student/r')).toEqual({ ok: true })
    expect(calls).toBe(2)
  })

  it('never retries a POST by default', async () => {
    let calls = 0
    server.use(http.post(`${API}/student/r`, () => {
      calls += 1
      return new HttpResponse(null, { status: 503 })
    }))
    await api.post('/student/r', {}).catch(() => undefined)
    expect(calls).toBe(1)
  })
})

describe('401 handling', () => {
  it('refreshes once and replays the request', async () => {
    let calls = 0
    refreshSession.mockResolvedValue(true)
    server.use(http.get(`${API}/student/secure`, () => {
      calls += 1
      return calls === 1
        ? HttpResponse.json({ status: 'error', message: 'Token expired. Please refresh your session.' }, { status: 401 })
        : HttpResponse.json({ status: 'success', data: { ok: 1 } })
    }))
    expect(await api.get('/student/secure')).toEqual({ ok: 1 })
    expect(refreshSession).toHaveBeenCalledTimes(1)
    expect(onSessionExpired).not.toHaveBeenCalled()
  })

  it('signals session expiry when the refresh fails', async () => {
    refreshSession.mockResolvedValue(false)
    server.use(http.get(`${API}/student/secure`, () => HttpResponse.json({ status: 'error', message: 'x' }, { status: 401 })))
    const err = await api.get('/student/secure').catch((e: unknown) => e)
    expect(isApiError(err) && err.kind).toBe('session_expired')
    expect(onSessionExpired).toHaveBeenCalledTimes(1)
  })

  it('does not loop when the replay is also 401', async () => {
    refreshSession.mockResolvedValue(true)
    server.use(http.get(`${API}/student/secure`, () => HttpResponse.json({ status: 'error', message: 'x' }, { status: 401 })))
    const err = await api.get('/student/secure').catch((e: unknown) => e)
    expect(isApiError(err) && err.kind).toBe('unauthenticated')
    expect(refreshSession).toHaveBeenCalledTimes(1)
  })

  it('skips the refresh for auth endpoints', async () => {
    server.use(http.post(`${API}/student/login`, () => HttpResponse.json({ status: 'error', message: 'Invalid credentials' }, { status: 401 })))
    await api.post('/student/login', {}, { skipAuthRefresh: true }).catch(() => undefined)
    expect(refreshSession).not.toHaveBeenCalled()
  })
})
