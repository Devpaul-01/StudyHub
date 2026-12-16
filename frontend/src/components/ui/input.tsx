import type { ComponentProps } from 'react'
import { cn } from '@/lib/cn'

export const controlClasses =
  'w-full rounded-md border border-control bg-surface px-3 text-fg placeholder:text-muted transition-colors hover:border-fg/60 aria-invalid:border-danger aria-invalid:bg-danger-soft disabled:cursor-not-allowed disabled:opacity-60 disabled:bg-sunken'

export function Input({ className, type = 'text', ...props }: ComponentProps<'input'>) {
  return <input type={type} className={cn(controlClasses, 'h-10 text-sm', className)} {...props} />
}

export function Textarea({ className, ...props }: ComponentProps<'textarea'>) {
  return <textarea className={cn(controlClasses, 'min-h-24 resize-y py-2 text-sm', className)} {...props} />
}
