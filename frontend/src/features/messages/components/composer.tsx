import { Loader2, Paperclip, SendHorizonal, X } from 'lucide-react'
import { useRef, useState, type ChangeEvent, type KeyboardEvent } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/input'
import { formatBytes } from '@/lib/format'
import { usePersistentState } from '@/lib/use-persistent-state'
import { uploadMessageResource } from '../api'
import { useSendTyping } from '../hooks/use-typing'
import type { Resource } from '../types'

// Mirrors MAX_BODY_LENGTH, MAX_RESOURCES and MAX_UPLOAD_BYTES on the server.
const MAX_BODY = 5000
const MAX_FILES = 10
const MAX_BYTES = 50 * 1024 * 1024

interface Pending {
  key: string
  name: string
  size: number
  state: 'uploading' | 'done' | 'error'
  /** 0 to 1 while uploading. */
  progress?: number
  resource?: Resource
}

interface Props {
  partnerId: number
  /** `false` while the socket is down: the text is kept, sending waits. */
  connected: boolean
  onSend: (body: string, resources: Resource[]) => boolean
}

export function Composer({ partnerId, connected, onSend }: Props) {
  const [text, setText] = usePersistentState(`dm-draft:${partnerId}`, '')
  const [files, setFiles] = useState<Pending[]>([])
  const input = useRef<HTMLInputElement>(null)
  const { typed, stop } = useSendTyping(partnerId)

  const uploading = files.some((f) => f.state === 'uploading')
  const ready = files.filter((f) => f.state === 'done' && f.resource).map((f) => f.resource!)
  const canSend = connected && !uploading && (text.trim().length > 0 || ready.length > 0)

  const submit = () => {
    if (!canSend) return
    if (onSend(text.trim(), ready)) {
      setText('')
      setFiles([])
      stop()
    }
  }

  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault()
      submit()
    }
  }

  const pick = (e: ChangeEvent<HTMLInputElement>) => {
    const picked = Array.from(e.target.files ?? [])
    e.target.value = ''
    for (const file of picked) {
      if (files.length >= MAX_FILES) return void toast.error(`You can attach up to ${MAX_FILES} files.`)
      if (file.size > MAX_BYTES) {
        toast.error(`${file.name} is larger than ${formatBytes(MAX_BYTES)}.`)
        continue
      }
      const key = `${file.name}-${file.size}-${Date.now()}-${Math.random()}`
      setFiles((prev) => [...prev, { key, name: file.name, size: file.size, state: 'uploading' }])
      uploadMessageResource(file, { onProgress: (progress) => setFiles((prev) => prev.map((f) => (f.key === key ? { ...f, progress } : f))) })
        .then((resource) => setFiles((prev) => prev.map((f) => (f.key === key ? { ...f, state: 'done', resource } : f))))
        .catch(() => setFiles((prev) => prev.map((f) => (f.key === key ? { ...f, state: 'error' } : f))))
    }
  }

  return (
    <div className="grid gap-2 border-t border-line bg-surface p-3">
      {files.length > 0 ? (
        <ul className="flex flex-wrap gap-2" aria-label="Attachments">
          {files.map((f) => (
            <li key={f.key} className="flex items-center gap-2 rounded-md border border-line px-2 py-1 text-sm">
              {f.state === 'uploading' ? <Loader2 className="size-4 animate-spin text-muted" aria-hidden="true" /> : null}
              <span className="max-w-40 truncate">{f.name}</span>
              {f.state === 'uploading' && f.progress !== undefined ? <span className="tabular text-xs text-muted">{Math.round(f.progress * 100)}%</span> : null}
              {f.state === 'error' ? <span className="text-danger">Upload failed</span> : null}
              <button type="button" aria-label={`Remove ${f.name}`} onClick={() => setFiles((prev) => prev.filter((x) => x.key !== f.key))}><X className="size-4" aria-hidden="true" /></button>
            </li>
          ))}
        </ul>
      ) : null}
      {!connected ? <p role="status" className="text-sm text-muted">Reconnecting… you can send again once you're back online.</p> : null}
      <div className="flex items-end gap-2">
        <input ref={input} type="file" multiple hidden onChange={pick} aria-label="Attach files" />
        <Button variant="ghost" size="icon" aria-label="Attach a file" onClick={() => input.current?.click()}><Paperclip aria-hidden="true" /></Button>
        <Textarea
          rows={1}
          value={text}
          maxLength={MAX_BODY}
          placeholder="Write a message"
          aria-label="Message"
          className="field-sizing-content max-h-40 min-h-10 flex-1 resize-none"
          onChange={(e) => { setText(e.target.value); if (e.target.value) typed() }}
          onKeyDown={onKeyDown}
        />
        <Button size="icon" aria-label="Send message" disabled={!canSend} onClick={submit}><SendHorizonal aria-hidden="true" /></Button>
      </div>
    </div>
  )
}
