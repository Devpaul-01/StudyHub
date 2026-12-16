import type { LucideIcon } from 'lucide-react'
import type { ReactNode } from 'react'
import { cn } from '@/lib/cn'

interface EmptyStateProps {
  icon?: LucideIcon
  title: string
  description?: ReactNode
  /** Typically a single `<Button>`. Empty states should invite an action. */
  action?: ReactNode
  className?: string
}

/** "Nothing here yet" with an invitation to act. Not for errors: use ErrorState. */
export function EmptyState({ icon: Icon, title, description, action, className }: EmptyStateProps) {
  return (
    <div className={cn('flex flex-col items-center gap-3 rounded-md border border-dashed border-line px-6 py-12 text-center', className)}>
      {Icon ? (
        <span className="flex size-12 items-center justify-center rounded-md bg-primary-soft text-primary">
          <Icon className="size-6" aria-hidden="true" />
        </span>
      ) : null}
      <h3 className="font-title text-xl">{title}</h3>
      {description ? <p className="max-w-sm text-sm text-muted">{description}</p> : null}
      {action ? <div className="mt-1">{action}</div> : null}
    </div>
  )
}
