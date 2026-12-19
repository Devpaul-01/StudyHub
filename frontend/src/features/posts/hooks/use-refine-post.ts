import { useCallback, useEffect, useRef, useState } from 'react'
import { api } from '@/core/api'
import { toApiError } from '@/core/api/errors'
import type { RefinedPost } from '../api'

export type RefineState =
  | { status: 'idle' }
  | { status: 'streaming'; received: number }
  | { status: 'ready'; refined: RefinedPost }
  | { status: 'failed'; message: string }

const UNUSABLE = 'Learnora couldn’t produce a usable rewrite this time. Try again, or add a hint about what to change.'

/**
 * Streams `POST /posts/:id/refine`. The raw chunks are fragments of the model's JSON, so they are
 * only counted (to show progress); the finished `{title, content}` arrives in the final `done`
 * event. `stop()` aborts the request; leaving the page does the same.
 */
export function useRefinePost(postId: number) {
  const [state, setState] = useState<RefineState>({ status: 'idle' })
  const controller = useRef<AbortController | null>(null)

  const stop = useCallback(() => {
    controller.current?.abort()
    controller.current = null
    setState({ status: 'idle' })
  }, [])

  useEffect(() => () => controller.current?.abort(), [])

  const start = useCallback(
    async (instructions: string) => {
      controller.current?.abort()
      const mine = new AbortController()
      controller.current = mine
      setState({ status: 'streaming', received: 0 })
      let received = 0
      let finished = false
      try {
        for await (const event of api.stream(`/student/posts/${postId}/refine`, { body: instructions ? { instructions } : {}, signal: mine.signal })) {
          let data: { type?: string; content?: string; error?: string; success?: boolean; refined?: RefinedPost }
          try {
            data = JSON.parse(event.data)
          } catch {
            continue
          }
          if (data.error) {
            finished = true
            setState({ status: 'failed', message: data.error })
            return
          }
          if (typeof data.content === 'string') {
            received += data.content.length
            setState({ status: 'streaming', received })
          }
          if (data.type === 'done') {
            finished = true
            const refined = data.refined
            setState(data.success && refined?.title && refined.content ? { status: 'ready', refined } : { status: 'failed', message: UNUSABLE })
            return
          }
        }
        if (!finished && !mine.signal.aborted) setState({ status: 'failed', message: 'The connection ended before Learnora finished. Try again.' })
      } catch (e) {
        if (mine.signal.aborted) return
        setState({ status: 'failed', message: toApiError(e).message })
      } finally {
        if (controller.current === mine) controller.current = null
      }
    },
    [postId],
  )

  return { state, start, stop, reset: stop }
}
