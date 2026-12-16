import { Dialog as D } from 'radix-ui'
import { X } from 'lucide-react'
import type { ComponentProps, ReactNode } from 'react'
import { cn } from '@/lib/cn'

export const Dialog = D.Root
export const DialogTrigger = D.Trigger
export const DialogClose = D.Close

interface DialogContentProps extends ComponentProps<typeof D.Content> {
  title: string
  description?: string
  /** Visually hide the title but keep it for screen readers. */
  hideTitle?: boolean
  footer?: ReactNode
}

/**
 * Modal dialog. `title` is required because an unlabelled dialog is an accessibility bug;
 * Radix traps focus, restores it on close and closes on Escape.
 */
export function DialogContent({ title, description, hideTitle, footer, children, className, ...props }: DialogContentProps) {
  return (
    <D.Portal>
      <D.Overlay className="fixed inset-0 z-50 animate-fade-in bg-overlay" />
      <D.Content
        className={cn(
          'fixed top-1/2 left-1/2 z-50 flex max-h-[calc(100dvh-2rem)] w-[calc(100vw-2rem)] max-w-lg -translate-x-1/2 -translate-y-1/2 animate-pop-in flex-col rounded-lg border border-line bg-surface shadow-float',
          className,
        )}
        {...props}
      >
        <div className="flex items-start justify-between gap-4 px-5 pt-5">
          <div className="grid gap-1">
            <D.Title className={cn('text-lg font-bold', hideTitle && 'sr-only')}>{title}</D.Title>
            {description ? <D.Description className="text-sm text-muted">{description}</D.Description> : null}
          </div>
          <D.Close aria-label="Close" className="-mt-1 -mr-2 inline-flex size-9 items-center justify-center rounded-md text-muted hover:bg-sunken hover:text-fg">
            <X className="size-5" aria-hidden="true" />
          </D.Close>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">{children}</div>
        {footer ? <div className="flex flex-wrap justify-end gap-2 border-t border-line px-5 py-3">{footer}</div> : null}
      </D.Content>
    </D.Portal>
  )
}
