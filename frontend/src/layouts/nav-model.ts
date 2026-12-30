import type { NavItem, SidebarSection } from '@/app/feature'
import { hasPermission } from '@/core/auth/permissions'
import type { CurrentUser } from '@/core/auth/types'

export const SECTION_LABELS: Record<SidebarSection, string | null> = { main: null, secondary: 'More', staff: 'Staff' }

export function visibleNav(items: NavItem[], user: CurrentUser | null): NavItem[] {
  // The product pages are student-only in the API, so staff accounts get just their own section.
  const staff = !!user && user.role !== 'student'
  return items.filter((i) => (!staff || i.section === 'staff') && (!i.permission || hasPermission(user, i.permission)))
}

export function groupBySection(items: NavItem[]): [SidebarSection, NavItem[]][] {
  const sections: SidebarSection[] = ['main', 'secondary', 'staff']
  return sections
    .map((s) => [s, items.filter((i) => (i.section ?? 'main') === s)] as [SidebarSection, NavItem[]])
    .filter(([, list]) => list.length > 0)
}

/** The mobile bottom bar holds at most 4 destinations (the fifth slot is "More"). */
export function bottomBarItems(items: NavItem[]): NavItem[] {
  return items.filter((i) => i.mobile).slice(0, 4)
}
