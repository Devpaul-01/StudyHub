import type { Browser, BrowserContext, Page } from '@playwright/test'
import { USERS, type UserKey } from './users'

export interface Session {
  context: BrowserContext
  page: Page
  /** A same-origin API caller that sends the session cookie and the CSRF header, for setting up or checking data. */
  api: {
    get: <T = unknown>(path: string) => Promise<T>
    post: <T = unknown>(path: string, data?: unknown) => Promise<T>
    put: <T = unknown>(path: string, data?: unknown) => Promise<T>
    del: <T = unknown>(path: string) => Promise<T>
  }
  close: () => Promise<void>
}

/** Open a second signed-in person in the same test (for flows that involve two students). */
export async function signedIn(browser: Browser, who: UserKey, baseURL: string): Promise<Session> {
  const context = await browser.newContext({ storageState: USERS[who].state, baseURL })
  const page = await context.newPage()
  const call = async <T>(method: 'get' | 'post' | 'put' | 'delete', path: string, data?: unknown): Promise<T> => {
    const cookies = await context.cookies()
    const csrf = decodeURIComponent(cookies.find((c) => c.name === 'csrf_token')?.value ?? '')
    const res = await context.request.fetch(`/api${path}`, { method: method.toUpperCase(), data, headers: { 'X-CSRF-Token': csrf } })
    if (!res.ok()) throw new Error(`${method.toUpperCase()} ${path} -> ${res.status()} ${await res.text()}`)
    const body = (await res.json().catch(() => ({}))) as { data?: T }
    return (body.data ?? body) as T
  }
  return {
    context,
    page,
    api: {
      get: (p) => call('get', p),
      post: (p, d) => call('post', p, d),
      put: (p, d) => call('put', p, d),
      del: (p) => call('delete', p),
    },
    close: () => context.close(),
  }
}
