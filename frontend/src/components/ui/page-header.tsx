import type { ReactNode } from 'react'
import { Breadcrumbs, type Crumb } from './breadcrumbs'
import { cn } from '@/lib/cn'

interface PageHeaderProps {
  title: string
  description?: ReactNode
  breadcrumbs?: Crumb[]
  /** Right-aligned actions (buttons). They wrap under the title on narrow screens. */
  actions?: ReactNode
  /** Small element beside the title, e.g. a status Badge. */
  meta?: ReactNode
  className?: string
}

/** Every page starts with one of these: it renders the page's single `<h1>`. */
export function PageHeader({ title, description, breadcrumbs, actions, meta, className }: PageHeaderProps) {
  return (
    <header className={cn('mb-6 grid gap-3 border-b border-line pb-5', className)}>
      {breadcrumbs?.length ? <Breadcrumbs items={breadcrumbs} /> : null}
      <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-3">
        <div className="grid min-w-0 gap-1">
          <div className="flex flex-wrap items-center gap-3">
            <h1 className="font-title text-3xl leading-tight break-words sm:text-4xl">{title}</h1>
            {meta}
          </div>
          {description ? <p className="max-w-prose text-muted">{description}</p> : null}
        </div>
        {actions ? <div className="flex flex-wrap items-center gap-2">{actions}</div> : null}
      </div>
    </header>
  )
}
