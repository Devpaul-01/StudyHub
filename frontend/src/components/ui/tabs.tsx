import { Tabs as T } from 'radix-ui'
import { useEffect, useRef, type ComponentProps } from 'react'
import { cn } from '@/lib/cn'

export const Tabs = T.Root

/** Scroll the strip sideways (never the page) until the selected tab is in view. */
function revealSelected(list: HTMLElement) {
  const tab = list.querySelector('[role="tab"][aria-selected="true"]')
  if (!tab) return
  const box = list.getBoundingClientRect()
  const sel = tab.getBoundingClientRect()
  if (sel.left < box.left || sel.right > box.right) list.scrollLeft += sel.left - box.left - (box.width - sel.width) / 2
}

export function TabsList({ className, ...props }: Omit<ComponentProps<typeof T.List>, 'ref'>) {
  const list = useRef<HTMLDivElement>(null)
  // On narrow screens the strip scrolls; a tab chosen by URL (or far to the right) must not stay hidden.
  useEffect(() => {
    const el = list.current
    if (!el) return
    revealSelected(el)
    const observer = new MutationObserver(() => revealSelected(el))
    observer.observe(el, { subtree: true, attributeFilter: ['aria-selected'] })
    return () => observer.disconnect()
  }, [])
  return <T.List ref={list} className={cn('flex gap-1 overflow-x-auto border-b border-line', className)} {...props} />
}

export function TabsTrigger({ className, ...props }: ComponentProps<typeof T.Trigger>) {
  return (
    <T.Trigger
      className={cn(
        '-mb-px inline-flex h-10 shrink-0 items-center gap-2 border-b-2 border-transparent px-3 text-sm font-semibold text-muted transition-colors hover:text-fg data-[state=active]:border-primary data-[state=active]:text-fg',
        className,
      )}
      {...props}
    />
  )
}

export function TabsContent({ className, ...props }: ComponentProps<typeof T.Content>) {
  return <T.Content className={cn('pt-4', className)} {...props} />
}
