import { Plus, X } from 'lucide-react'
import { useId, useState } from 'react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/field'

interface TagEditorProps {
  label: string
  items: string[]
  onAdd: (value: string) => void | Promise<unknown>
  onRemove: (value: string) => void | Promise<unknown>
  max: number
  maxLength: number
  placeholder?: string
  /** Quick-add suggestions (already-added ones are hidden). */
  suggestions?: string[]
  disabled?: boolean
}

/** A list of short strings with an add box. Used for skills, goals and subjects. */
export function TagEditor({ label, items, onAdd, onRemove, max, maxLength, placeholder, suggestions = [], disabled }: TagEditorProps) {
  const id = useId()
  const [draft, setDraft] = useState('')
  const atLimit = items.length >= max
  const taken = new Set(items.map((i) => i.toLowerCase()))
  const offered = suggestions.filter((s) => !taken.has(s.toLowerCase())).slice(0, 8)

  async function add(value: string) {
    const v = value.trim()
    if (!v || taken.has(v.toLowerCase()) || atLimit) return
    setDraft('')
    await onAdd(v)
  }

  return (
    <div className="grid grid-cols-1 gap-2">
      <div className="flex items-baseline justify-between gap-2">
        <Label htmlFor={id}>{label}</Label>
        <span className="text-sm text-muted">{items.length}/{max}</span>
      </div>
      {items.length > 0 ? (
        <ul className="flex flex-wrap gap-2" aria-label={label}>
          {items.map((item) => (
            <li key={item}>
              <Badge tone="primary" className="gap-1 pr-1">
                {item}
                <button
                  type="button"
                  disabled={disabled}
                  aria-label={`Remove ${item}`}
                  className="inline-flex size-5 items-center justify-center rounded-sm hover:bg-sunken"
                  onClick={() => void onRemove(item)}
                >
                  <X className="size-3" aria-hidden="true" />
                </button>
              </Badge>
            </li>
          ))}
        </ul>
      ) : null}
      <div className="flex gap-2">
        <Input
          id={id}
          value={draft}
          maxLength={maxLength}
          disabled={disabled || atLimit}
          placeholder={atLimit ? `Limit of ${max} reached` : placeholder}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault()
              void add(draft)
            }
          }}
        />
        <Button type="button" variant="secondary" disabled={disabled || atLimit || draft.trim() === ''} onClick={() => void add(draft)}>
          <Plus aria-hidden="true" /> Add
        </Button>
      </div>
      {offered.length > 0 && !atLimit ? (
        <div className="flex flex-wrap items-center gap-2 text-sm text-muted">
          Popular:
          {offered.map((s) => (
            <button key={s} type="button" disabled={disabled} className="rounded-sm border border-line px-2 py-0.5 text-fg hover:bg-sunken" onClick={() => void add(s)}>
              {s}
            </button>
          ))}
        </div>
      ) : null}
    </div>
  )
}
