import type { ComponentProps } from 'react'
import { cn } from '@/lib/cn'

/** Semantic table in a horizontally scrollable frame so it never breaks the page on mobile. */
export function Table({ className, ...props }: ComponentProps<'table'>) {
  return (
    <div className="overflow-x-auto rounded-md border border-line bg-surface" tabIndex={0} role="region" aria-label={props['aria-label']}>
      <table className={cn('w-full border-collapse text-left text-sm', className)} {...props} />
    </div>
  )
}
export const TableHead = ({ className, ...props }: ComponentProps<'thead'>) => (
  <thead className={cn('border-b border-line bg-sunken text-xs text-muted', className)} {...props} />
)
export const TableBody = ({ className, ...props }: ComponentProps<'tbody'>) => (
  <tbody className={cn('[&_tr:last-child]:border-0', className)} {...props} />
)
export const TableRow = ({ className, ...props }: ComponentProps<'tr'>) => (
  <tr className={cn('border-b border-line transition-colors hover:bg-sunken/60', className)} {...props} />
)
export const TableHeaderCell = ({ className, ...props }: ComponentProps<'th'>) => (
  <th scope="col" className={cn('h-10 px-4 font-semibold whitespace-nowrap', className)} {...props} />
)
export const TableCell = ({ className, ...props }: ComponentProps<'td'>) => (
  <td className={cn('px-4 py-3 align-middle', className)} {...props} />
)
