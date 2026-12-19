import { useState, type FormEvent } from 'react'
import { Button } from '@/components/ui/button'
import { FormError } from '@/components/ui/form-error'
import { Textarea } from '@/components/ui/input'
import { errorMessage } from '@/core/api/errors'

const MAX = 5000

interface CommentFormProps {
  label: string
  submitLabel: string
  initial?: string
  autoFocus?: boolean
  onSubmit: (text: string) => Promise<unknown>
  onCancel?: () => void
}

/** Used for new comments, replies and edits. Keeps the draft when the server refuses it. */
export function CommentForm({ label, submitLabel, initial = '', autoFocus, onSubmit, onCancel }: CommentFormProps) {
  const [text, setText] = useState(initial)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string>()
  const trimmed = text.trim()

  async function submit(e: FormEvent) {
    e.preventDefault()
    if (!trimmed || pending) return
    setPending(true)
    setError(undefined)
    try {
      await onSubmit(trimmed)
      setText('')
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
      <div className="flex items-center justify-end gap-2">
        {text.length > MAX - 500 ? <span className="mr-auto text-xs text-muted">{MAX - text.length} characters left</span> : null}
        {onCancel ? (
          <Button type="button" variant="ghost" size="sm" onClick={onCancel}>
            Cancel
          </Button>
        ) : null}
        <Button type="submit" size="sm" disabled={!trimmed} loading={pending}>
          {submitLabel}
        </Button>
      </div>
    </form>
  )
}
