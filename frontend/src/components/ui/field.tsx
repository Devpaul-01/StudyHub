import { Label as RadixLabel } from 'radix-ui'
import { cloneElement, isValidElement, useId, type ComponentProps, type ReactElement, type ReactNode } from 'react'
import { cn } from '@/lib/cn'

export function Label({ className, ...props }: ComponentProps<typeof RadixLabel.Root>) {
  return <RadixLabel.Root className={cn('text-sm font-semibold text-fg', className)} {...props} />
}

interface FieldProps {
  label: ReactNode
  /** Error message; sets `aria-invalid` on the control and is announced to screen readers. */
  error?: string
  hint?: ReactNode
  required?: boolean
  className?: string
  /** A single form control. Its `id`, `aria-invalid` and `aria-describedby` are wired for you. */
  children: ReactElement<{ id?: string; 'aria-invalid'?: boolean; 'aria-describedby'?: string }>
}

/** Label + control + hint + error with the accessibility wiring done once. */
export function Field({ label, error, hint, required, className, children }: FieldProps) {
  const autoId = useId()
  const id = children.props.id ?? autoId
  const hintId = hint ? `${id}-hint` : undefined
  const errorId = error ? `${id}-error` : undefined
  const describedBy = [hintId, errorId].filter(Boolean).join(' ') || undefined

  return (
    <div className={cn('grid gap-1.5', className)}>
      <Label htmlFor={id}>
        {label}
        {required ? <span aria-hidden="true" className="ml-0.5 text-danger">*</span> : null}
      </Label>
      {isValidElement(children)
        ? cloneElement(children, { id, 'aria-invalid': error ? true : undefined, 'aria-describedby': describedBy })
        : children}
      {hint ? <p id={hintId} className="text-sm text-muted">{hint}</p> : null}
      {error ? <p id={errorId} role="alert" className="text-sm font-medium text-danger">{error}</p> : null}
    </div>
  )
}
