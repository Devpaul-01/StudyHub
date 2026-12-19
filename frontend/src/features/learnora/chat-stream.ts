import { api } from '@/core/api'
import type { Quota, StreamEvent } from './types'

/** Turn one SSE `data:` payload into a typed event. Unknown shapes are ignored, never thrown. */
export function parseStreamEvent(raw: string): StreamEvent {
  let d: unknown
  try {
    d = JSON.parse(raw)
  } catch {
    return { kind: 'ignored' }
  }
  if (typeof d !== 'object' || d === null) return { kind: 'ignored' }
  const o = d as Record<string, unknown>

  if (typeof o.content === 'string') return { kind: 'content', text: o.content }
  if (typeof o.error === 'string') return { kind: 'error', message: o.error, code: typeof o.code === 'string' ? o.code : undefined }
  switch (o.type) {
    case 'start':
      return { kind: 'start', model: typeof o.model === 'string' ? o.model : undefined, provider: typeof o.provider === 'string' ? o.provider : undefined }
    case 'provider_switch':
      return { kind: 'provider_switch', provider: typeof o.new_provider === 'string' ? o.new_provider : undefined }
    case 'done':
      return {
        kind: 'done',
        complete: o.complete !== false,
        canContinue: o.can_continue === true,
        code: typeof o.code === 'string' ? o.code : undefined,
        quota: isQuota(o.quota) ? o.quota : undefined,
      }
    default:
      return { kind: 'ignored' }
  }
}

function isQuota(v: unknown): v is Quota {
  return typeof v === 'object' && v !== null && typeof (v as Quota).remaining === 'number' && typeof (v as Quota).daily_limit === 'number'
}

/** Open the chat stream. `form` carries `conversation_id`, `message`, `mode` and the files. Abort with `signal`. */
export async function* streamChat(form: FormData, signal: AbortSignal): AsyncGenerator<StreamEvent, void, void> {
  for await (const ev of api.stream('/student/learnora/api/chat', { body: form, signal })) {
    const parsed = parseStreamEvent(ev.data)
    if (parsed.kind !== 'ignored') yield parsed
  }
}
