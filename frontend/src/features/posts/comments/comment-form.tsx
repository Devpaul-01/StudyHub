import { Paperclip } from 'lucide-react'
import { useState, type FormEvent } from 'react'
import { Button } from '@/components/ui/button'
import { FormError } from '@/components/ui/form-error'
import { Textarea } from '@/components/ui/input'
import { errorMessage } from '@/core/api/errors'
import { ResourceUploader } from '../components/resource-uploader'
import type { PostResource } from '../types'

const MAX = 5000
export const COMMENT_MAX_FILES = 5

interface CommentFormProps {
  label: string
  submitLabel: string
  initial?: string
  initialResources?: PostResource[]
  autoFocus?: boolean
  onSubmit: (text: string, resources: PostResource[]) => Promise<unknown>
  onCancel?: () => void
}

/** Used for new comments, replies and edits. Keeps the draft when the server refuses it. */
export function CommentForm({ label, submitLabel, initial = '', initialResources, autoFocus, onSubmit, onCancel }: CommentFormProps) {
  const [text, setText] = useState(initial)
  const [resources, setResources] = useState<PostResource[]>(initialResources ?? [])
  const [attaching, setAttaching] = useState((initialResources?.length ?? 0) > 0)
  const [uploading, setUploading] = useState(false)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string>()
  const trimmed = text.trim()

  async function submit(e: FormEvent) {
    e.preventDefault()
    if (!trimmed || pending || uploading) return
    setPending(true)
    setError(undefined)
    try {
      await onSubmit(trimmed, resources)
      setText('')
      setResources([])
      setAttaching(false)
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setPending(false)
    }
  }

  return (
    <form onSubmit={submit} className="grid gap-2">
      <FormError message={error} />
      <Textarea aria-label={label} value={text} onChange={(e) => setText(e.target.value)} rows={3} maxLength={MAX} autoFocus={autoFocus} placeholder={label} />
      {attaching ? <ResourceUploader value={resources} onChange={setResources} max={COMMENT_MAX_FILES} onBusyChange={setUploading} /> : null}
      <div className="flex items-center justify-end gap-2">
        {!attaching ? (
          <Button type="button" variant="ghost" size="sm" onClick={() => setAttaching(true)}>
            <Paperclip aria-hidden="true" /> Attach
          </Button>
        ) : null}
        {text.length > MAX - 500 ? <span className="mr-auto text-xs text-muted">{MAX - text.length} characters left</span> : null}
        {onCancel ? (
          <Button type="button" variant="ghost" size="sm" onClick={onCancel}>
            Cancel
          </Button>
        ) : null}
        <Button type="submit" size="sm" disabled={!trimmed || uploading} loading={pending}>
          {submitLabel}
        </Button>
      </div>
    </form>
  )
}
