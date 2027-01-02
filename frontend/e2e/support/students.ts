import { execFileSync } from 'node:child_process'
import path from 'node:path'
import { test as base, type Browser, type Page } from '@playwright/test'
import { PASSWORD } from './users'

export interface Student {
  id: number
  username: string
  name: string
  page: Page
  api: {
    get: <T = unknown>(path: string) => Promise<T>
    post: <T = unknown>(path: string, data?: unknown) => Promise<T>
    put: <T = unknown>(path: string, data?: unknown) => Promise<T>
  }
}

const root = path.resolve(process.cwd(), '..')
let serial = 0

function create(name: string, subjects: string[]): { id: number; username: string; name: string } {
  const username = `e2e_${Date.now().toString(36)}_${process.pid}_${serial++}`
  const out = execFileSync(process.env.E2E_PYTHON ?? 'python3', ['scripts/e2e_student.py', username, name, ...subjects], {
    cwd: root,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    env: {
      ...process.env,
      DATABASE_NEW_URL: process.env.E2E_DATABASE_URL ?? 'postgresql://postgres:postgres@localhost:5432/studyhub_e2e',
      REDIS_URL: process.env.E2E_REDIS_URL ?? 'redis://localhost:6379/5',
      DB_SSLMODE: process.env.DB_SSLMODE ?? 'disable',
      SECRET_KEY: 'e2e-only-secret',
      FLASK_ENV: 'development',
      SCHEDULER_ENABLED: 'false',
      PYTHONPATH: '.',
    },
  })
  const line = out.split('\n').find((l) => l.startsWith('STUDENT '))
  if (!line) throw new Error(`could not create a student:\n${out}`)
  return JSON.parse(line.slice('STUDENT '.length)) as { id: number; username: string; name: string }
}

async function signIn(browser: Browser, baseURL: string, who: { id: number; username: string; name: string }): Promise<Student> {
  const context = await browser.newContext({ baseURL })
  const res = await context.request.post('/api/student/login', { data: { username_or_email: who.username, password: PASSWORD } })
  if (!res.ok()) throw new Error(`sign in ${who.username}: ${res.status()} ${await res.text()}`)
  const page = await context.newPage()
  const call = async <T>(method: string, url: string, data?: unknown): Promise<T> => {
    const csrf = decodeURIComponent((await context.cookies()).find((c) => c.name === 'csrf_token')?.value ?? '')
    const r = await context.request.fetch(`/api${url}`, { method, data, headers: { 'X-CSRF-Token': csrf } })
    if (!r.ok()) throw new Error(`${method} ${url} -> ${r.status()} ${await r.text()}`)
    const body = (await r.json()) as { data?: T }
    return (body.data ?? body) as T
  }
  return { ...who, page, api: { get: (u) => call('GET', u), post: (u, d) => call('POST', u, d), put: (u, d) => call('PUT', u, d) } }
}

interface Fixtures {
  /** A new signed-in student; closed when the test ends. */
  student: (name: string, subjects?: string[]) => Promise<Student>
}

export const test = base.extend<Fixtures>({
  student: async ({ browser, baseURL }, provide) => {
    const opened: Student[] = []
    await provide(async (name, subjects = []) => {
      const s = await signIn(browser, baseURL!, create(name, subjects))
      opened.push(s)
      return s
    })
    await Promise.all(opened.map((s) => s.page.context().close()))
  },
})

/** Make two students connected, through the same requests the app sends. */
export async function connect(a: Student, b: Student): Promise<void> {
  await a.api.post(`/student/connections/request/${b.id}`, {})
  const received = await b.api.get<unknown>('/student/connections/requests/received')
  const list = (Array.isArray(received) ? received : ((received as { requests?: unknown[] }).requests ?? [])) as { request_id?: number; id?: number }[]
  const id = list[0]?.request_id ?? list[0]?.id
  await b.api.post(`/student/connections/accept/${id}`, {})
}

export { expect } from '@playwright/test'
