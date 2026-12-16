import { NavLink } from 'react-router'
import type { NavItem } from '@/app/feature'
import { cn } from '@/lib/cn'

const noBadge = () => undefined

function Badge({ item }: { item: NavItem }) {
  const useBadge = item.useBadge ?? noBadge
  const count = useBadge()
  if (!count) return null
  return (
    <span className="tabular ml-auto min-w-5 rounded-full bg-primary px-1.5 text-center text-xs leading-5 font-bold text-primary-fg" aria-label={`${count} new`}>
      {count > 99 ? '99+' : count}
    </span>
  )
}

interface SidebarLinkProps {
  item: NavItem
  collapsed?: boolean
  onNavigate?: () => void
}

/** One sidebar entry. Active state shows a left bar (the notebook margin) plus a soft fill. */
export function SidebarLink({ item, collapsed, onNavigate }: SidebarLinkProps) {
  return (
    <NavLink
      to={item.to}
      end={item.end}
      onClick={onNavigate}
      title={collapsed ? item.label : undefined}
      className={({ isActive }) =>
        cn(
          'relative flex h-10 items-center gap-3 rounded-md px-3 text-sm font-semibold transition-colors',
          isActive ? 'bg-primary-soft text-fg before:absolute before:inset-y-2 before:-left-1 before:w-1 before:rounded-full before:bg-primary' : 'text-muted hover:bg-sunken hover:text-fg',
          collapsed && 'justify-center px-0',
        )
      }
    >
      <item.icon className="size-5 shrink-0" aria-hidden="true" />
      <span className={cn('truncate', collapsed && 'sr-only')}>{item.label}</span>
      {collapsed ? null : <Badge item={item} />}
    </NavLink>
  )
}

export function BottomLink({ item }: { item: NavItem }) {
  const useBadge = item.useBadge ?? noBadge
  const count = useBadge()
  return (
    <NavLink
      to={item.to}
      end={item.end}
      className={({ isActive }) =>
        cn('relative flex h-14 flex-1 flex-col items-center justify-center gap-0.5 text-xs font-semibold', isActive ? 'text-primary' : 'text-muted')
      }
    >
      <span className="relative">
        <item.icon className="size-5" aria-hidden="true" />
        {count ? <span className="absolute -top-1 -right-2 size-2.5 rounded-full bg-primary" aria-label={`${count} new`} /> : null}
      </span>
      {item.label}
    </NavLink>
  )
}
