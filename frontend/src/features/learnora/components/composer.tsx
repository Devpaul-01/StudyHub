import { Paperclip, Send, Square, X } from 'lucide-react'
import { useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Select } from '@/components/ui/select'
import { Textarea } from '@/components/ui/input'
import { ACCEPT, MAX_ATTACHMENTS, checkAttachment } from '../attachments'
import { MODES, type Mode, type Quota } from '../types'

const MAX_CHARS = 2000

interface Props {
  busy: boolean
  disabled?: boolean
  quota: Quota | undefined
  mode: Mode
  onModeChange: (mode: Mode) => void
  onSend: (text: string, files: File[]) => void
  onStop: () => void
}

export function Composer({ busy, disabled, quota, mode, onModeChange, onSend, onStop }: Props) {
  const [text, setText] = useState('')
  const [files, setFiles] = useState<File[]>([])
  const [problem, setProblem] = useState<string>()
  const picker = useRef<HTMLInputElement>(null)

  const noQuota = quota !== undefined && quota.remaining <= 0
  const canSend = !busy && !disabled && !noQuota && (text.trim() !== '' || files.length > 0)

  function addFiles(list: FileList | null) {
    if (!list) return
    setProblem(undefined)
    const next = [...files]
    for (const f of Array.from(list)) {
      const why = checkAttachment(f)
      if (why) return setProblem(why)
      if (next.length >= MAX_ATTACHMENTS) return setProblem(`You can attach up to ${MAX_ATTACHMENTS} files per message.`)
      next.push(f)
    }
    setFiles(next)
    if (picker.current) picker.current.value = ''
  }

  function submit() {
    if (!canSend) return
    onSend(text.trim(), files)
    setText('')
    setFiles([])
    setProblem(undefined)
  }

  return (
    <div className="border-t border-line bg-surface px-4 py-3">
      <div className="mx-auto grid max-w-3xl gap-2">
        {files.length > 0 ? (
          <ul className="flex flex-wrap gap-2" aria-label="Attachments">
            {files.map((f, i) => (
              <li key={`${f.name}-${i}`} className="inline-flex items-center gap-1 rounded-md border border-line px-2 py-1 text-sm">
                {f.name}
                <button type="button" aria-label={`Remove ${f.name}`} className="rounded-sm p-0.5 hover:bg-sunken" onClick={() => setFiles((cur) => cur.filter((_, j) => j !== i))}>
                  <X className="size-3.5" aria-hidden="true" />
                </button>
              </li>
            ))}
          </ul>
        ) : null}
        {problem ? <p role="alert" className="text-sm font-medium text-danger">{problem}</p> : null}
        <Textarea
          aria-label="Message Learnora"
          rows={2}
          value={text}
          maxLength={MAX_CHARS}
          disabled={disabled || noQuota}
          placeholder={noQuota ? 'You’ve used all of today’s messages.' : 'Ask anything. Shift+Enter for a new line.'}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault()
              submit()
            }
          }}
        />
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <input ref={picker} type="file" multiple accept={ACCEPT} className="sr-only" aria-label="Attach files" onChange={(e) => addFiles(e.target.files)} />
            <Button type="button" variant="ghost" size="sm" disabled={busy || disabled || noQuota} onClick={() => picker.current?.click()}>
              <Paperclip aria-hidden="true" /> Attach
            </Button>
            <Select aria-label="Reply style" value={mode} onValueChange={(v) => onModeChange(v as Mode)} options={MODES.map((m) => ({ value: m.value, label: m.label }))} />
          </div>
          <div className="flex items-center gap-3">
            {quota ? <span className="text-xs text-muted">{quota.remaining} of {quota.daily_limit} messages left today</span> : null}
            {busy ? (
              <Button type="button" variant="secondary" onClick={onStop}><Square aria-hidden="true" /> Stop</Button>
            ) : (
              <Button type="button" disabled={!canSend} onClick={submit}><Send aria-hidden="true" /> Send</Button>
            )}
          </div>
        </div>
      </div>
    </div>
  )
}
