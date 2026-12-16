import type { FieldValues, Path, UseFormReturn } from 'react-hook-form'
import { toApiError } from '@/core/api'

/**
 * Form conventions (see the foundation doc):
 *  - React Hook Form + a Zod schema via `zodResolver` for client-side validation.
 *  - Server errors go through `applyApiErrors`: field-level messages land on their inputs,
 *    everything else is returned so the form can show it in a `<FormError>` banner.
 *
 *     try { await mutateAsync(values) }
 *     catch (e) { setFormError(applyApiErrors(form, e)) }
 */
export function applyApiErrors<T extends FieldValues>(form: UseFormReturn<T>, error: unknown, fieldMap: Record<string, Path<T>> = {}): string | undefined {
  const e = toApiError(error)
  let matched = 0
  for (const [serverField, message] of Object.entries(e.fieldErrors)) {
    const name = (fieldMap[serverField] ?? serverField) as Path<T>
    if (name in form.getValues()) {
      form.setError(name, { type: 'server', message })
      matched += 1
    }
  }
  const first = Object.keys(e.fieldErrors)[0]
  if (matched > 0 && first) {
    form.setFocus((fieldMap[first] ?? first) as Path<T>)
    return undefined
  }
  return e.kind === 'aborted' ? undefined : e.message
}
