import { ChevronRight } from 'lucide-react'
import { Fragment } from 'react'
import { Link } from 'react-router'

export interface Crumb {
  label: string
  /** Omit on the last item: it is the current page. */
  to?: string
}

export function Breadcrumbs({ items }: { items: Crumb[] }) {
  return (
    <nav aria-label="Breadcrumb">
      <ol className="flex flex-wrap items-center gap-1 text-sm text-muted">
        {items.map((c, i) => {
          const last = i === items.length - 1
          return (
            <Fragment key={`${c.label}-${i}`}>
              <li className="min-w-0">
                {c.to && !last ? (
                  <Link to={c.to} className="rounded-sm hover:text-fg hover:underline">{c.label}</Link>
                ) : (
                  <span aria-current={last ? 'page' : undefined} className={last ? 'font-semibold text-fg' : undefined}>{c.label}</span>
                )}
              </li>
              {!last ? <li aria-hidden="true"><ChevronRight className="size-3.5" /></li> : null}
            </Fragment>
          )
        })}
      </ol>
    </nav>
  )
}
