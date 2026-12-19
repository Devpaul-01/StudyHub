import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent } from '@/components/ui/dialog'
import { Field } from '@/components/ui/field'
import { FormError } from '@/components/ui/form-error'
import { Input } from '@/components/ui/input'
import { errorMessage } from '@/core/api/errors'
import type { BookmarkFolder } from './api'

interface NameDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  title: string
  submitLabel: string
  initial?: string
  onSubmit: (name: string) => Promise<unknown>
}

/** Create or rename a folder. Server messages (duplicate name…) are shown as they come. */
export function FolderNameDialog({ open, onOpenChange, title, submitLabel, initial = '', onSubmit }: NameDialogProps) {
  const [name, setName] = useState(initial)
  const [error, setError] = useState<string>()
  const [pending, setPending] = useState(false)

  async function submit() {
    if (!name.trim()) return setError('Give the folder a name')
    setPending(true)
    setError(undefined)
    try {
      await onSubmit(name.trim())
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
        title={title}
        footer={
          <>
            <Button variant="ghost" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button loading={pending} onClick={() => void submit()}>
              {submitLabel}
            </Button>
          </>
        }
      >
        <form
          className="grid gap-3"
          onSubmit={(e) => {
            e.preventDefault()
            void submit()
          }}
        >
          <FormError message={error} />
          <Field label="Folder name">
            <Input value={name} maxLength={60} autoFocus autoComplete="off" onChange={(e) => setName(e.target.value)} />
          </Field>
        </form>
      </DialogContent>
    </Dialog>
  )
}

interface DeleteDialogProps {
  folder: BookmarkFolder | null
  onOpenChange: (open: boolean) => void
  onDelete: (mode: 'move' | 'delete') => Promise<unknown>
}

/** Deleting a folder asks what happens to what's inside, because one choice loses data. */
export function DeleteFolderDialog({ folder, onOpenChange, onDelete }: DeleteDialogProps) {
  const [error, setError] = useState<string>()
  const [pending, setPending] = useState<'move' | 'delete'>()

  async function run(mode: 'move' | 'delete') {
    setPending(mode)
    setError(undefined)
    try {
      await onDelete(mode)
      onOpenChange(false)
    } catch (e) {
      setError(errorMessage(e))
    } finally {
      setPending(undefined)
    }
  }

  return (
    <Dialog open={folder !== null} onOpenChange={onOpenChange}>
      <DialogContent
        title={`Delete “${folder?.name ?? ''}”?`}
        description={folder && folder.count > 0 ? `This folder has ${folder.count} saved post${folder.count === 1 ? '' : 's'}. What should happen to them?` : 'This folder is empty.'}
        footer={
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
        }
      >
        <div className="grid gap-2">
          <FormError message={error} />
          <Button variant="secondary" loading={pending === 'move'} disabled={pending === 'delete'} onClick={() => void run('move')}>
            Delete folder, keep posts in Saved
          </Button>
          {folder && folder.count > 0 ? (
            <Button variant="danger" loading={pending === 'delete'} disabled={pending === 'move'} onClick={() => void run('delete')}>
              Delete folder and remove its bookmarks
            </Button>
          ) : null}
        </div>
      </DialogContent>
    </Dialog>
  )
}
