import { X } from 'lucide-react'
import { useState, type KeyboardEvent } from 'react'
import { Input } from '@/components/ui/input'
import { MAX_TAGS, normalizeTag } from '../schemas'

interface TagInputProps {
  id?: string
  value: string[]
  onChange: (tags: string[]) => void
  'aria-describedby'?: string
}

/** Type a tag and press Enter or a comma. Backspace on an empty box removes the last one. */
export function TagInput({ id, value, onChange, 'aria-describedby': describedBy }: TagInputProps) {
  const [draft, setDraft] = useState('')
  const full = value.length >= MAX_TAGS

  function commit(text: string) {
    const tag = normalizeTag(text)
    if (tag && !value.includes(tag) && !full) onChange([...value, tag])
    setDraft('')
  }

  function onKeyDown(e: KeyboardEvent<HTMLInputElement>) {
    if (e.key === 'Enter' || e.key === ',') {
      e.preventDefault()
      commit(draft)
    } else if (e.key === 'Backspace' && draft === '' && value.length) {
      onChange(value.slice(0, -1))
    }
  }

  return (
    <div className="grid gap-2">
      {value.length ? (
        <ul className="flex flex-wrap gap-1.5" aria-label="Chosen tags">
          {value.map((tag) => (
            <li key={tag} className="inline-flex items-center gap-1 rounded-sm bg-primary-soft py-0.5 pr-1 pl-2 text-sm font-semibold text-primary">
              #{tag}
              <button type="button" className="inline-flex size-5 items-center justify-center rounded-sm hover:bg-primary/10" aria-label={`Remove tag ${tag}`} onClick={() => onChange(value.filter((t) => t !== tag))}>
                <X className="size-3.5" aria-hidden="true" />
              </button>
            </li>
          ))}
        </ul>
      ) : null}
      <Input
        id={id}
        value={draft}
        disabled={full}
        placeholder={full ? `You can add up to ${MAX_TAGS} tags` : 'Add a tag and press Enter'}
        aria-describedby={describedBy}
        autoComplete="off"
        onChange={(e) => setDraft(e.target.value)}
        onKeyDown={onKeyDown}
        onBlur={() => commit(draft)}
      />
    </div>
  )
}
