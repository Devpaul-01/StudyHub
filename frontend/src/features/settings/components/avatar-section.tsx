import { Trash2, Upload } from 'lucide-react'
import { useRef, useState } from 'react'
import { UserAvatar } from '@/components/ui/avatar'
import { Button } from '@/components/ui/button'
import { ConfirmDialog } from '@/components/ui/confirm-dialog'
import { FormError } from '@/components/ui/form-error'
import { toApiError } from '@/core/api'
import { formatBytes } from '@/lib/format'
import { useRemoveAvatar, useUploadAvatar } from '../hooks/use-settings'
import type { MyProfile } from '../types'
import { SectionCard } from './section-card'

const ALLOWED = ['image/jpeg', 'image/png', 'image/gif', 'image/webp']
/** The backend enforces 16 MB for every upload. */
const MAX_BYTES = 16 * 1024 * 1024

export function AvatarSection({ profile }: { profile: MyProfile }) {
  const upload = useUploadAvatar()
  const remove = useRemoveAvatar()
  const input = useRef<HTMLInputElement>(null)
  const abort = useRef<AbortController | null>(null)
  const [progress, setProgress] = useState<number | null>(null)
  const [error, setError] = useState<string>()
  const [confirming, setConfirming] = useState(false)

  async function onPick(file: File | undefined) {
    if (!file) return
    setError(undefined)
    if (!ALLOWED.includes(file.type)) return setError('Choose a JPG, PNG, GIF or WebP image.')
    if (file.size > MAX_BYTES) return setError(`That image is ${formatBytes(file.size)}. The limit is ${formatBytes(MAX_BYTES)}.`)

    abort.current = new AbortController()
    setProgress(0)
    try {
      await upload.mutateAsync({ file, onProgress: setProgress, signal: abort.current.signal })
    } catch (e) {
      const err = toApiError(e)
      if (err.kind !== 'aborted') setError(err.message)
    } finally {
      setProgress(null)
      abort.current = null
      if (input.current) input.current.value = ''
    }
  }

  const uploading = progress !== null
  return (
    <SectionCard title="Profile picture" description="JPG, PNG, GIF or WebP. It is shown at up to 512 px.">
      <div className="flex flex-wrap items-center gap-4">
        <UserAvatar name={profile.name} src={profile.avatar} size="xl" />
        <div className="grid grid-cols-1 gap-2">
          <div className="flex flex-wrap gap-2">
            <input ref={input} type="file" accept={ALLOWED.join(',')} className="sr-only" aria-label="Choose a profile picture" onChange={(e) => void onPick(e.target.files?.[0])} />
            <Button type="button" variant="secondary" disabled={uploading} onClick={() => input.current?.click()}>
              <Upload aria-hidden="true" /> {profile.avatar ? 'Change picture' : 'Upload picture'}
            </Button>
            {uploading ? (
              <Button type="button" variant="ghost" onClick={() => abort.current?.abort()}>Cancel upload</Button>
            ) : profile.avatar ? (
              <Button type="button" variant="ghost" onClick={() => setConfirming(true)}>
                <Trash2 aria-hidden="true" /> Remove
              </Button>
            ) : null}
          </div>
          {uploading ? (
            <div role="progressbar" aria-label="Upload progress" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(progress * 100)} className="h-2 w-56 overflow-hidden rounded-sm bg-sunken">
              <div className="h-full bg-primary transition-[width]" style={{ width: `${Math.round(progress * 100)}%` }} />
            </div>
          ) : null}
        </div>
      </div>
      <FormError message={error} />
      <ConfirmDialog
        open={confirming}
        onOpenChange={setConfirming}
        title="Remove your profile picture?"
        description="Your initials will be shown instead."
        confirmLabel="Remove"
        tone="danger"
        onConfirm={() => remove.mutateAsync()}
      />
    </SectionCard>
  )
}
