import type { ComponentProps } from 'react'
import { cn } from '@/lib/cn'

/** Flat surface separated by a 1px rule. No shadow: shadows are reserved for floating layers. */
export function Card({ className, ...props }: ComponentProps<'div'>) {
  return <div className={cn('rounded-md border border-line bg-surface', className)} {...props} />
}
export function CardHeader({ className, ...props }: ComponentProps<'div'>) {
  return <div className={cn('flex items-start justify-between gap-3 border-b border-line px-4 py-3', className)} {...props} />
}
export function CardTitle({ className, ...props }: ComponentProps<'h3'>) {
  return <h3 className={cn('text-base font-bold', className)} {...props} />
}
export function CardBody({ className, ...props }: ComponentProps<'div'>) {
  return <div className={cn('p-4', className)} {...props} />
}
export function CardFooter({ className, ...props }: ComponentProps<'div'>) {
  return <div className={cn('flex items-center gap-2 border-t border-line px-4 py-3', className)} {...props} />
}
