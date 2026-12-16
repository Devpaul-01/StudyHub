import { AlertCircle } from 'lucide-react'
import { cn } from '@/lib/cn'

/** Form-level error banner for failures that don't belong to a single field. Renders nothing when empty. */
export function FormError({ message, className }: { message?: string; className?: string }) {
  if (!message) return null
  return (
    <div role="alert" className={cn('flex items-start gap-2 rounded-md border border-danger/40 bg-danger-soft px-3 py-2.5 text-sm font-medium text-danger', className)}>
      <AlertCircle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
      <span>{message}</span>
    </div>
  )
}

/** Informational banner (same shape, neutral tone) e.g. "Your session expired". */
export function InfoBanner({ children, className }: { children: React.ReactNode; className?: string }) {
  return (
    <div role="status" className={cn('rounded-md border border-line bg-info-soft px-3 py-2.5 text-sm font-medium text-info', className)}>
      {children}
    </div>
  )
}
