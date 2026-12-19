import { useSearchParams } from 'react-router'

/** The open submission lives in the URL (`?submission=12`) so it can be linked, reloaded and closed with Back. */
export function useSubmissionParam() {
  const [params, setParams] = useSearchParams()
  const raw = Number(params.get('submission'))
  const id = Number.isInteger(raw) && raw > 0 ? raw : undefined
  const open = (submissionId: number) => setParams((p) => { const n = new URLSearchParams(p); n.set('submission', String(submissionId)); return n })
  const close = () => setParams((p) => { const n = new URLSearchParams(p); n.delete('submission'); return n }, { replace: true })
  return { id, open, close }
}
