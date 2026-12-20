import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent } from '@/components/ui/dialog'
import { Field } from '@/components/ui/field'
import { FormError } from '@/components/ui/form-error'
import { Textarea } from '@/components/ui/input'
import { errorMessage } from '@/core/api/errors'
import { NOTE_MAX } from './api'

interface NoteDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  postTitle: string
  initial: string
  onSave: (notes: string) => Promise<unknown>
}

/** Edit the private note kept with a bookmark. Saving an empty note removes it. */
export function NoteDialog({ open, onOpenChange, postTitle, initial, onSave }: NoteDialogProps) {
  const [text, setText] = useState(initial)
  const [error, setError] = useState<string>()
  const [pending, setPending] = useState(false)

  async function save() {
    setPending(true)
    setError(undefined)
    try {
      await onSave(text.trim())
      onOpenChange(false)
    } catch (e) {
      setError(errorMessage(e))
    } finally {
      setPending(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        title={initial ? 'Edit note' : 'Add a note'}
        description={`Only you can see this. It stays with “${postTitle}”.`}
        footer={
          <>
            <Button variant="ghost" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button loading={pending} onClick={() => void save()}>
              Save note
            </Button>
          </>
        }
      >
        <div className="grid gap-3">
          <FormError message={error} />
          <Field label="Note" hint={`${text.length.toLocaleString()} / ${NOTE_MAX.toLocaleString()}`}>
            <Textarea rows={5} maxLength={NOTE_MAX} value={text} onChange={(e) => setText(e.target.value)} autoFocus />
          </Field>
        </div>
      </DialogContent>
    </Dialog>
  )
}
