import { Search, X } from 'lucide-react'
import { useEffect, useState, type ComponentProps } from 'react'
import { controlClasses } from './input'
import { useDebouncedValue } from '@/lib/use-debounced-value'
import { cn } from '@/lib/cn'

interface SearchInputProps extends Omit<ComponentProps<'input'>, 'value' | 'onChange' | 'type'> {
  value: string
  onValueChange: (value: string) => void
  /** Delay before `onValueChange` fires while typing. Clearing and Enter fire immediately. */
  debounceMs?: number
}

/** Search box with a clear button and debounced change events. Controlled by `value`. */
export function SearchInput({ value, onValueChange, debounceMs = 300, className, placeholder = 'Search', 'aria-label': ariaLabel, ...props }: SearchInputProps) {
  const [draft, setDraft] = useState(value)
  const debounced = useDebouncedValue(draft, debounceMs)

  // Pick up external changes (e.g. URL navigation) without an effect.
  const [seenValue, setSeenValue] = useState(value)
  if (value !== seenValue) {
    setSeenValue(value)
    setDraft(value)
  }
  useEffect(() => {
    if (debounced !== value) onValueChange(debounced)
    // eslint-disable-next-line react-hooks/exhaustive-deps -- fire only when the debounced draft changes
  }, [debounced])

  return (
    <form
      role="search"
      className={cn('relative', className)}
      onSubmit={(e) => {
        e.preventDefault()
        onValueChange(draft)
      }}
    >
      <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted" aria-hidden="true" />
      <input
        type="search"
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        placeholder={placeholder}
        aria-label={ariaLabel ?? placeholder}
        className={cn(controlClasses, 'h-10 px-9 text-sm [&::-webkit-search-cancel-button]:appearance-none')}
        {...props}
      />
      {draft ? (
        <button
          type="button"
          aria-label="Clear search"
          onClick={() => {
            setDraft('')
            onValueChange('')
          }}
          className="absolute top-1/2 right-1.5 inline-flex size-7 -translate-y-1/2 items-center justify-center rounded-sm text-muted hover:bg-sunken hover:text-fg"
        >
          <X className="size-4" aria-hidden="true" />
        </button>
      ) : null}
    </form>
  )
}
