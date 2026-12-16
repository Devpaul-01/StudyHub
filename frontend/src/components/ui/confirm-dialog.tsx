import { AlertDialog as A } from 'radix-ui'
import { useState, type ReactNode } from 'react'
import { buttonVariants } from './button'
import { Spinner } from './spinner'
import { cn } from '@/lib/cn'

interface ConfirmDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  title: string
  description?: ReactNode
  confirmLabel?: string
  cancelLabel?: string
  /** `danger` styles the confirm button as destructive. */
  tone?: 'default' | 'danger'
  /** May be async; the dialog stays open and shows a spinner until it settles. Throw to keep it open. */
  onConfirm: () => void | Promise<void>
}

/** Confirmation for destructive or irreversible actions. Focus starts on Cancel. */
export function ConfirmDialog({ open, onOpenChange, title, description, confirmLabel = 'Confirm', cancelLabel = 'Cancel', tone = 'default', onConfirm }: ConfirmDialogProps) {
  const [pending, setPending] = useState(false)

  async function handleConfirm(e: React.MouseEvent) {
    e.preventDefault()
    setPending(true)
    try {
      await onConfirm()
      onOpenChange(false)
    } catch {
      // The caller is responsible for surfacing the error (toast, inline). Keep the dialog open.
    } finally {
      setPending(false)
    }
  }

  return (
    <A.Root open={open} onOpenChange={(o) => (pending ? undefined : onOpenChange(o))}>
      <A.Portal>
        <A.Overlay className="fixed inset-0 z-50 animate-fade-in bg-overlay" />
        <A.Content className="fixed top-1/2 left-1/2 z-50 w-[calc(100vw-2rem)] max-w-md -translate-x-1/2 -translate-y-1/2 animate-pop-in rounded-lg border border-line bg-surface p-5 shadow-float">
          <A.Title className="text-lg font-bold">{title}</A.Title>
          {description ? <A.Description className="mt-1.5 text-sm text-muted">{description}</A.Description> : null}
          <div className="mt-5 flex justify-end gap-2">
            <A.Cancel className={buttonVariants({ variant: 'secondary' })} disabled={pending}>{cancelLabel}</A.Cancel>
            <A.Action onClick={handleConfirm} className={cn(buttonVariants({ variant: tone === 'danger' ? 'danger' : 'primary' }))} aria-busy={pending || undefined}>
              {pending ? <Spinner className="size-4" label="" /> : null}
              {confirmLabel}
            </A.Action>
          </div>
        </A.Content>
      </A.Portal>
    </A.Root>
  )
}
