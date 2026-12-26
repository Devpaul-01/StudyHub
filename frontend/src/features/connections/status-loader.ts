import { api } from '@/core/api'
import type { UserRelationship } from './types'

const MAX_PER_REQUEST = 100 // MAX_STATUS_BATCH on the server

interface Waiting {
  resolve: (value: UserRelationship) => void
  reject: (error: unknown) => void
}

let queue = new Map<number, Waiting[]>()
let scheduled = false

/**
 * One user's relationship to you. Every call made in the same tick (a screen full of
 * ConnectButtons) is answered by a single `POST /student/connections/status`.
 */
export function loadRelationship(userId: number): Promise<UserRelationship> {
  return new Promise((resolve, reject) => {
    const waiting = queue.get(userId)
    if (waiting) waiting.push({ resolve, reject })
    else queue.set(userId, [{ resolve, reject }])
    if (!scheduled) {
      scheduled = true
      setTimeout(flush, 0)
    }
  })
}

function flush() {
  const batch = queue
  queue = new Map()
  scheduled = false
  const ids = [...batch.keys()]
  for (let start = 0; start < ids.length; start += MAX_PER_REQUEST) void send(ids.slice(start, start + MAX_PER_REQUEST), batch)
}

async function send(ids: number[], batch: Map<number, Waiting[]>) {
  try {
    const { statuses } = await api.post<{ statuses: Record<string, UserRelationship> }>('/student/connections/status', { user_ids: ids })
    for (const id of ids) batch.get(id)?.forEach((w) => w.resolve(statuses[String(id)] ?? { state: 'none' }))
  } catch (error) {
    for (const id of ids) batch.get(id)?.forEach((w) => w.reject(error))
  }
}
