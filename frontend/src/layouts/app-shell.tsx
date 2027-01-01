import { Dialog } from 'radix-ui'
import { Menu, PanelLeftClose, PanelLeftOpen, X } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { Link, Outlet, ScrollRestoration, useLocation, useMatches } from 'react-router'
import type { RouteHandle } from '@/app/feature'
import { useRegistry } from '@/app/registry-context'
import { Tooltip } from '@/components/ui/tooltip'
import { useAuth } from '@/core/auth/use-auth'
import { RealtimeProvider } from '@/core/realtime/realtime'
import { cn } from '@/lib/cn'
import { usePersistentState } from '@/lib/use-persistent-state'
import { useDocumentTitle } from '@/lib/use-document-title'
import { Wordmark } from './logo'
import { BottomLink, SidebarLink } from './nav-link'
import { bottomBarItems, groupBySection, SECTION_LABELS, visibleNav } from './nav-model'
import { UserMenu } from './user-menu'

/**
 * The signed-in layout: sidebar (icon rail on desktop, drawer on mobile), header, content, and a
 * bottom bar on small screens. It renders whatever the registry holds. It has no feature-specific
 * knowledge, so adding a page never requires editing it.
 *
 * Structure adapted from the responsive-drawer approach of 21st.dev "Dashboard Shell"
 * (@isaiahbjork, id 43212): inert main content behind the drawer and aria-current navigation.
 * The visuals, tokens and behaviour are StudyHub's own.
 */
export function AppShell() {
  const { user } = useAuth()
  const registry = useRegistry()
  const nav = visibleNav(registry.nav, user)
  const sections = groupBySection(nav)
  const bottom = bottomBarItems(nav)

  const [collapsed, setCollapsed] = usePersistentState('studyhub.sidebar.collapsed', false)
  const [drawerOpen, setDrawerOpen] = useState(false)

  const location = useLocation()
  const matches = useMatches()
  const handle = [...matches].reverse().map((m) => m.handle as RouteHandle | undefined).find((h) => h?.title || h?.fullBleed !== undefined)
  const title = [...matches].reverse().map((m) => (m.handle as RouteHandle | undefined)?.title).find(Boolean)
  useDocumentTitle(title)

  // Close the drawer on navigation and move focus to the page so keyboard/screen-reader users land at the top.
  const mainRef = useRef<HTMLElement>(null)
  const firstRender = useRef(true)
  useEffect(() => {
    setDrawerOpen(false) // eslint-disable-line react-hooks/set-state-in-effect -- reacting to a route change
    if (firstRender.current) {
      firstRender.current = false
      return
    }
    // Not when the person is typing in a field that stayed on screen: a new chat gets its own URL while
    // they may already be writing the next message.
    const active = document.activeElement
    if (mainRef.current?.contains(active) && active?.matches('input, textarea, select, [contenteditable]:not([contenteditable="false"])')) return
    mainRef.current?.focus({ preventScroll: true })
  }, [location.pathname])

  const fullBleed = handle?.fullBleed === true

  const sidebarBody = (isCollapsed: boolean, onNavigate?: () => void) => (
    <nav aria-label="Primary" className="flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto px-3 py-4">
      {sections.map(([section, items]) => (
        <div key={section} className="grid gap-1">
          {SECTION_LABELS[section] && !isCollapsed ? <p className="px-3 pb-1 text-xs font-semibold text-muted">{SECTION_LABELS[section]}</p> : null}
          {items.map((item) => (
            <SidebarLink key={item.id} item={item} collapsed={isCollapsed} onNavigate={onNavigate} />
          ))}
        </div>
      ))}
    </nav>
  )

  return (
    <RealtimeProvider>
    <div className="min-h-dvh bg-bg">
      <a href="#main" className="sr-only z-[70] rounded-md bg-surface px-4 py-2 font-semibold focus:not-sr-only focus:fixed focus:top-3 focus:left-3">
        Skip to content
      </a>

      {/* Desktop sidebar */}
      <aside
        className={cn(
          'fixed inset-y-0 left-0 z-30 hidden flex-col border-r border-line bg-surface transition-[width] duration-200 ease-out-quart lg:flex',
          collapsed ? 'w-[4.5rem]' : 'w-(--sidebar-width)',
        )}
      >
        <div className={cn('flex h-(--header-height) shrink-0 items-center border-b border-line', collapsed ? 'justify-center' : 'px-4')}>
          <Link to="/" className="rounded-sm" aria-label="StudyHub home"><Wordmark compact={collapsed} /></Link>
        </div>
        {sidebarBody(collapsed)}
        <div className="border-t border-line p-3">
          <Tooltip content={collapsed ? 'Expand sidebar' : 'Collapse sidebar'} side="right">
            <button
              type="button"
              onClick={() => setCollapsed(!collapsed)}
              aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
              aria-expanded={!collapsed}
              className={cn('flex h-10 w-full items-center gap-3 rounded-md px-3 text-sm font-semibold text-muted hover:bg-sunken hover:text-fg', collapsed && 'justify-center px-0')}
            >
              {collapsed ? <PanelLeftOpen className="size-5" aria-hidden="true" /> : <PanelLeftClose className="size-5" aria-hidden="true" />}
              {collapsed ? null : 'Collapse'}
            </button>
          </Tooltip>
        </div>
      </aside>

      {/* Mobile drawer */}
      <Dialog.Root open={drawerOpen} onOpenChange={setDrawerOpen}>
        <Dialog.Portal>
          <Dialog.Overlay className="fixed inset-0 z-40 animate-fade-in bg-overlay lg:hidden" />
          <Dialog.Content className="fixed inset-y-0 left-0 z-50 flex w-72 max-w-[85vw] animate-slide-in-left flex-col border-r border-line bg-surface shadow-float lg:hidden">
            <Dialog.Title className="sr-only">Navigation</Dialog.Title>
            <Dialog.Description className="sr-only">Main navigation links</Dialog.Description>
            <div className="flex h-(--header-height) shrink-0 items-center justify-between border-b border-line pr-2 pl-4">
              <Wordmark />
              <Dialog.Close aria-label="Close navigation" className="inline-flex size-10 items-center justify-center rounded-md text-muted hover:bg-sunken hover:text-fg">
                <X className="size-5" aria-hidden="true" />
              </Dialog.Close>
            </div>
            {sidebarBody(false, () => setDrawerOpen(false))}
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>

      <div className={cn('flex min-h-dvh flex-col transition-[padding] duration-200 ease-out-quart', collapsed ? 'lg:pl-[4.5rem]' : 'lg:pl-(--sidebar-width)')}>
        <header className="sticky top-0 z-20 flex h-(--header-height) shrink-0 items-center gap-2 border-b border-line bg-bg/95 px-3 backdrop-blur-sm sm:px-5">
          <button
            type="button"
            className="inline-flex size-10 items-center justify-center rounded-md text-fg hover:bg-sunken lg:hidden"
            aria-label="Open navigation"
            onClick={() => setDrawerOpen(true)}
          >
            <Menu className="size-5" aria-hidden="true" />
          </button>
          <Link to="/" className="rounded-sm lg:hidden" aria-label="StudyHub home"><Wordmark compact /></Link>
          <div className="ml-auto flex items-center gap-1">
            {registry.headerActions.map((a) => <a.component key={a.id} />)}
            <UserMenu />
          </div>
        </header>

        <main
          id="main"
          ref={mainRef}
          tabIndex={-1}
          className={cn('flex-1 outline-none', fullBleed ? 'flex min-h-0 flex-col' : 'mx-auto w-full max-w-(--content-max) px-4 py-6 sm:px-6 lg:py-8', bottom.length > 0 &&
              (fullBleed
                ? 'pb-[calc(var(--bottom-nav-height)+env(safe-area-inset-bottom))] lg:pb-0'
                : 'pb-[calc(var(--bottom-nav-height)+env(safe-area-inset-bottom)+1.5rem)] lg:pb-8'))}
        >
          <Outlet />
        </main>
      </div>

      {bottom.length > 0 ? (
        <nav aria-label="Quick links" className="pb-safe fixed inset-x-0 bottom-0 z-20 flex border-t border-line bg-surface lg:hidden">
          {bottom.map((item) => <BottomLink key={item.id} item={item} />)}
          <button type="button" onClick={() => setDrawerOpen(true)} className="flex h-14 flex-1 flex-col items-center justify-center gap-0.5 text-xs font-semibold text-muted">
            <Menu className="size-5" aria-hidden="true" />
            More
          </button>
        </nav>
      ) : null}

      <ScrollRestoration />
    </div>
    </RealtimeProvider>
  )
}
