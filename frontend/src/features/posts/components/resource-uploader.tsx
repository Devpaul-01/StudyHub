import { FileText, Paperclip, X } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import { errorMessage } from '@/core/api/errors'
import { uploadPostResource } from '../hooks/use-post-editor'
import { MAX_RESOURCES } from '../schemas'
import type { PostResource } from '../types'

interface Uploading {
  key: number
  name: string
  progress: number
  error?: string
  controller: AbortController
}

interface ResourceUploaderProps {
  value: PostResource[]
  onChange: (next: PostResource[]) => void
  /** Defaults to the post limit. */
  max?: number
  /** True while any file is still uploading, so the form can wait for it. */
  onBusyChange?: (busy: boolean) => void
}

/** Attach files one at a time to Cloudinary through the backend; each shows progress and can be cancelled. */
export function ResourceUploader({ value, onChange, max = MAX_RESOURCES, onBusyChange }: ResourceUploaderProps) {
  const input = useRef<HTMLInputElement>(null)
  const next = useRef(1)
  const latest = useRef(value)
  useEffect(() => {
    latest.current = value
  }, [value])
  const [busy, setBusy] = useState<Uploading[]>([])
  const uploading = busy.some((b) => !b.error)
  useEffect(() => {
    onBusyChange?.(uploading)
  }, [uploading, onBusyChange])
  const slots = max - value.length - busy.filter((b) => !b.error).length

  const patch = (key: number, change: Partial<Uploading>) => setBusy((all) => all.map((b) => (b.key === key ? { ...b, ...change } : b)))
  const drop = (key: number) => setBusy((all) => all.filter((b) => b.key !== key))

  async function add(files: FileList | null) {
    if (!files) return
    for (const file of Array.from(files).slice(0, Math.max(0, slots))) {
      const key = next.current++
      const controller = new AbortController()
      setBusy((all) => [...all, { key, name: file.name, progress: 0, controller }])
      try {
        const resource = await uploadPostResource(file, { signal: controller.signal, onProgress: (p) => patch(key, { progress: p }) })
        // Read the list as it is now: another upload may have finished while this one ran.
        onChange([...latest.current, { url: resource.url, type: resource.type, filename: resource.filename }])
        drop(key)
      } catch (e) {
        if (controller.signal.aborted) drop(key)
        else patch(key, { error: errorMessage(e) })
      }
    }
    if (input.current) input.current.value = ''
  }

  return (
    <div className="grid gap-2">
      <ul className="grid gap-2" aria-label="Attached files">
        {value.map((r, i) => (
          <li key={`${r.url}-${i}`} className="flex items-center gap-2 rounded-md border border-line px-3 py-2 text-sm">
            <FileText className="size-4 shrink-0 text-muted" aria-hidden="true" />
            <span className="min-w-0 flex-1 truncate">{String(r.filename ?? r.url)}</span>
            <button type="button" className="inline-flex size-8 items-center justify-center rounded-md text-muted hover:bg-sunken hover:text-fg" aria-label={`Remove ${String(r.filename ?? 'file')}`} onClick={() => onChange(value.filter((_, j) => j !== i))}>
              <X className="size-4" aria-hidden="true" />
            </button>
          </li>
        ))}
        {busy.map((b) => (
          <li key={b.key} className="grid gap-1 rounded-md border border-line px-3 py-2 text-sm">
            <div className="flex items-center gap-2">
              <span className="min-w-0 flex-1 truncate">{b.name}</span>
              <button type="button" className="text-sm font-semibold text-muted hover:text-fg" onClick={() => (b.error ? drop(b.key) : b.controller.abort())}>
                {b.error ? 'Dismiss' : 'Cancel'}
              </button>
            </div>
            {b.error ? (
              <p role="alert" className="font-medium text-danger">
                {b.error}
              </p>
            ) : (
              <progress className="h-1.5 w-full" max={1} value={b.progress} aria-label={`Uploading ${b.name}`} />
            )}
          </li>
        ))}
      </ul>
      <input ref={input} type="file" multiple hidden aria-label="Choose files" onChange={(e) => void add(e.target.files)} />
      <Button type="button" variant="secondary" size="sm" className="justify-self-start" disabled={slots <= 0} onClick={() => input.current?.click()}>
        <Paperclip aria-hidden="true" /> Attach files
      </Button>
      <p className="text-sm text-muted">{slots <= 0 ? `You’ve reached the limit of ${max} files.` : `Up to ${max} files.`}</p>
    </div>
  )
}
