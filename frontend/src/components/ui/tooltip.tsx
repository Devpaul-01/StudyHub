import { Tooltip as T } from 'radix-ui'
import type { ReactNode } from 'react'

/** Mount once near the app root (done in AppProviders). */
export const TooltipProvider = ({ children }: { children: ReactNode }) => (
  <T.Provider delayDuration={250} skipDelayDuration={100}>{children}</T.Provider>
)

/**
 * Short, non-interactive hint for an icon button or truncated text. Never put essential
 * information only in a tooltip: touch users cannot hover.
 */
export function Tooltip({ content, children, side = 'top' }: { content: ReactNode; children: ReactNode; side?: 'top' | 'right' | 'bottom' | 'left' }) {
  return (
    <T.Root>
      <T.Trigger asChild>{children}</T.Trigger>
      <T.Portal>
        <T.Content side={side} sideOffset={6} className="z-50 max-w-64 animate-fade-in rounded-sm bg-fg px-2.5 py-1.5 text-xs font-medium text-bg">
          {content}
        </T.Content>
      </T.Portal>
    </T.Root>
  )
}
