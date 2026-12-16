import { cn } from '@/lib/cn'

export function LogoMark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 32 32" className={cn('size-8', className)} aria-hidden="true">
      <rect width="32" height="32" rx="8" className="fill-primary" />
      <path d="M9 21.5V11l7-3 7 3v10.5l-7-3z" fill="none" className="stroke-primary-fg" strokeWidth="2" strokeLinejoin="round" />
      <path d="M16 8v13.5" className="stroke-primary-fg" strokeWidth="2" />
    </svg>
  )
}

export function Wordmark({ className, compact }: { className?: string; compact?: boolean }) {
  return (
    <span className={cn('inline-flex items-center gap-2.5', className)}>
      <LogoMark />
      {compact ? <span className="sr-only">StudyHub</span> : <span className="text-lg font-extrabold tracking-tight">StudyHub</span>}
    </span>
  )
}
