import { useQueryClient } from '@tanstack/react-query'
import { useCallback, useEffect, useRef, useState } from 'react'
import { isApiError } from '@/core/api'
import { buildChatForm, createConversation, learnoraKeys, type ChatRequest } from '../api'
import { streamChat } from '../chat-stream'
import type { ConversationPage, Mode, Quota } from '../types'
import { conversationQuery } from './use-learnora'

export interface SendInput {
  text: string
  mode: Mode
  files: File[]
  postId?: number
  isContinue?: boolean
}

/** What is on screen while a turn is in flight, before the server's copy replaces it. */
export interface PendingTurn {
  userText: string
  fileNames: string[]
  assistantText: string
  /** `sending` until the first byte of the reply arrives. */
  phase: 'sending' | 'streaming'
  isContinue: boolean
}

/** 5xx bodies are never shown by the API client, so the provider codes the chat route sends get wording here. */
const PROVIDER_TEXT: Record<string, string> = {
  provider_unavailable: 'The AI service is temporarily unavailable. Please try again in a moment.',
  provider_busy: 'The AI service is busy right now. Please try again shortly.',
  provider_timeout: 'The AI took too long to respond. Please try again.',
}

export type ChatErrorKind = 'busy' | 'limit' | 'failed'
export interface ChatError {
  kind: ChatErrorKind
  message: string
  /** Nothing was produced, so resending the same message is safe. */
  canRetry: boolean
}

/** What the stored conversation looks like, cheaply: how many messages, and how long the last one is. */
function signature(data: { pages: ConversationPage[] } | undefined): string {
  const head = data?.pages[0]
  const last = head?.messages.at(-1)
  const text = typeof last?.content === 'string' ? last.content : JSON.stringify(last?.content ?? '')
  return `${head?.total_messages ?? 0}:${text.length}`
}
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

interface Options {
  conversationId: number | undefined
  /** Called once a reply to the first message of a new conversation has finished. */
  onCreated: (id: number) => void
}

/**
 * One chat turn at a time: create the conversation if needed, stream the reply, and hand over to the
 * server's stored copy when it ends. Stop aborts the request; the server keeps whatever was written and
 * marks it incomplete, which is what the Continue button resumes.
 */
export function useChat({ conversationId, onCreated }: Options) {
  const qc = useQueryClient()
  const [pending, setPending] = useState<PendingTurn>()
  const [error, setError] = useState<ChatError>()
  const controller = useRef<AbortController | null>(null)
  const created = useRef<number | undefined>(undefined)
  const last = useRef<SendInput | null>(null)
  const alive = useRef(true)
  // Unmounting (navigating away) abandons the reply rather than leaving a stream nobody reads.
  useEffect(() => {
    alive.current = true
    return () => {
      alive.current = false
      controller.current?.abort()
    }
  }, [])

  const run = useCallback(
    async (input: SendInput) => {
      if (controller.current) return
      last.current = input
      setError(undefined)
      setPending({ userText: input.isContinue ? '' : input.text, fileNames: input.files.map((f) => f.name), assistantText: '', phase: 'sending', isContinue: !!input.isContinue })
      const ac = new AbortController()
      controller.current = ac

      let id = conversationId ?? created.current
      let aborted = false
      let produced = false
      let streamError: { message: string; code?: string } | undefined
      let finished = false
      const before = id !== undefined ? signature(qc.getQueryData(learnoraKeys.detail(id))) : signature(undefined)
      try {
        if (id === undefined) {
          id = (await createConversation()).conversation_id
          created.current = id
        }
        const request: ChatRequest = { conversationId: id, text: input.text, mode: input.mode, files: input.files, postId: input.postId, isContinue: input.isContinue }
        for await (const ev of streamChat(buildChatForm(request), ac.signal)) {
          if (!alive.current) break
          if (ev.kind === 'content') {
            produced = produced || ev.text.length > 0
            setPending((p) => (p ? { ...p, phase: 'streaming', assistantText: p.assistantText + ev.text } : p))
          } else if (ev.kind === 'error') {
            streamError = { message: ev.message, code: ev.code }
          } else if (ev.kind === 'done') {
            finished = true
            if (ev.quota) qc.setQueryData(learnoraKeys.sub('stats'), (old: { user_quota: Quota } | undefined) => ({ ...(old ?? {}), user_quota: { ...old?.user_quota, ...ev.quota } }))
          }
        }
      } catch (e) {
        if (isApiError(e) && e.kind === 'aborted') {
          // Stopped by the person (or by leaving the page): not an error.
          aborted = true
        } else if (isApiError(e) && e.kind === 'conflict' && e.code === 'turn_in_progress') {
          setError({ kind: 'busy', message: 'A reply is already being written for this conversation. Wait for it to finish, then try again.', canRetry: true })
        } else if (isApiError(e) && (e.code === 'daily_limit_reached' || e.kind === 'rate_limited')) {
          setError({ kind: 'limit', message: e.message, canRetry: false })
        } else {
          const text = isApiError(e) ? ((e.code && PROVIDER_TEXT[e.code]) || e.message) : 'Something went wrong. Please try again.'
          setError({ kind: 'failed', message: text, canRetry: true })
        }
      } finally {
        controller.current = null
      }

      if (streamError) setError({ kind: 'failed', message: streamError.message, canRetry: !produced })
      if (alive.current) {
        if (aborted && id !== undefined) {
          // The server only notices the closed connection on its next write, then saves what was written
          // (marked incomplete). Looking once, immediately, finds nothing, so look again until it appears.
          for (const wait of produced ? [250, 500, 1000, 2000] : [400]) {
            await sleep(wait)
            await qc.refetchQueries({ queryKey: learnoraKeys.detail(id) })
            if (!alive.current || signature(qc.getQueryData(learnoraKeys.detail(id))) !== before) break
          }
        }
        // Swap the on-screen copy for the stored one before clearing it, so nothing flickers or doubles.
        // A chat that has only just been created has nothing cached to refetch. Load it now: arriving at its
        // URL without it would swap the messages for a skeleton and disable the composer under the person.
        await Promise.all([
          id === undefined ? undefined : conversationId === undefined ? qc.prefetchInfiniteQuery(conversationQuery(id)) : qc.refetchQueries({ queryKey: learnoraKeys.detail(id) }),
          qc.invalidateQueries({ queryKey: learnoraKeys.lists() }),
          qc.invalidateQueries({ queryKey: learnoraKeys.sub('stats') }),
        ])
        setPending(undefined)
        if (finished && !streamError && conversationId === undefined && id !== undefined) onCreated(id)
      }
    },
    [conversationId, onCreated, qc],
  )

  const send = useCallback((input: SendInput) => run(input), [run])
  const stop = useCallback(() => controller.current?.abort(), [])
  const retry = useCallback(() => (last.current ? run(last.current) : Promise.resolve()), [run])
  const continueReply = useCallback((mode: Mode) => run({ text: '', mode, files: [], isContinue: true }), [run])
  const dismissError = useCallback(() => setError(undefined), [])

  return { pending, error, send, stop, retry, continueReply, dismissError, busy: pending !== undefined }
}
