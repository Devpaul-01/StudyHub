import { AlertTriangle, Lock, SearchX, WifiOff } from 'lucide-react'
import type { ReactNode } from 'react'
import { Button } from './button'
import { cn } from '@/lib/cn'
import { isApiError, type ApiError } from '@/core/api/errors'

interface ErrorStateProps {
  /** Pass the caught error and the copy/icon are chosen for you. */
  error?: unknown
  title?: string
  description?: ReactNode
  onRetry?: () => void
  className?: string
  /** Smaller layout for inline use inside a card or list. */
  compact?: boolean
}

function describe(error: unknown): { icon: typeof AlertTriangle; title: string; description: string } {
  if (isApiError(error)) return presentApiError(error)
  return { icon: AlertTriangle, title: 'Something went wrong', description: 'An unexpected error occurred. Try again.' }
}

function presentApiError(e: ApiError) {
  switch (e.kind) {
    case 'network':
      return { icon: WifiOff, title: 'Can’t reach StudyHub', description: 'Check your connection and try again.' }
    case 'timeout':
      return { icon: WifiOff, title: 'That took too long', description: 'The server didn’t respond in time. Try again.' }
    case 'forbidden':
      return { icon: Lock, title: 'You don’t have access', description: e.message }
    case 'not_found':
      return { icon: SearchX, title: 'Not found', description: e.message || 'This page or item doesn’t exist, or it was removed.' }
    case 'rate_limited':
      return { icon: AlertTriangle, title: 'Slow down a moment', description: e.message }
    default:
      return { icon: AlertTriangle, title: 'Something went wrong', description: e.message }
  }
}

/** Failure state with a retry. Use for any failed query; never show a blank area. */
export function ErrorState({ error, title, description, onRetry, className, compact }: ErrorStateProps) {
  const d = describe(error)
  const Icon = d.icon
  return (
    <div role="alert" className={cn('flex flex-col items-center gap-3 rounded-md border border-line bg-surface text-center', compact ? 'px-4 py-6' : 'px-6 py-12', className)}>
      <span className="flex size-12 items-center justify-center rounded-md bg-danger-soft text-danger">
        <Icon className="size-6" aria-hidden="true" />
      </span>
      <h3 className="font-title text-xl">{title ?? d.title}</h3>
      <p className="max-w-sm text-sm text-muted">{description ?? d.description}</p>
      {onRetry ? <Button variant="secondary" onClick={onRetry}>Try again</Button> : null}
    </div>
  )
}
