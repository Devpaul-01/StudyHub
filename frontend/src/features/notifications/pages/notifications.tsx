import { Bell, CheckCheck, Settings, Trash2 } from 'lucide-react'
import { useState } from 'react'
import { Link, useSearchParams } from 'react-router'
import { paths } from '@/app/paths'
import { QueryBoundary } from '@/components/feedback/query-boundary'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { ConfirmDialog } from '@/components/ui/confirm-dialog'
import { EmptyState } from '@/components/ui/empty-state'
import { LoadMore } from '@/components/ui/pagination'
import { PageHeader } from '@/components/ui/page-header'
import { NotificationRow } from '../components/notification-row'
import { PushPrompt } from '../components/push-prompt'
import { useDeleteAllNotifications, useMarkAllRead } from '../hooks/use-notification-actions'
import { useNotificationList } from '../hooks/use-notification-list'
import { useUnreadNotificationCount } from '../hooks/use-unread-notification-count'
import { FILTERS } from '../types'

export function NotificationsPage() {
  const [params, setParams] = useSearchParams()
  const filter = FILTERS.some((f) => f.value === params.get('type')) ? (params.get('type') ?? '') : ''
  const unreadOnly = params.get('unread') === '1'
  const query = useNotificationList(filter, unreadOnly)
  const unread = useUnreadNotificationCount() ?? 0
  const markAll = useMarkAllRead()
  const clearAll = useDeleteAllNotifications()
  const [confirmClear, setConfirmClear] = useState(false)

  const update = (next: { type?: string; unread?: boolean }) => {
    const type = next.type ?? filter
    const only = next.unread ?? unreadOnly
    const p = new URLSearchParams()
    if (type) p.set('type', type)
    if (only) p.set('unread', '1')
    setParams(p, { replace: true })
  }

  return (
    <>
      <PageHeader
        title="Notifications"
        description={unread > 0 ? `${unread} unread` : 'You are all caught up.'}
        actions={
          <>
            <Button variant="secondary" loading={markAll.isPending} disabled={unread === 0} onClick={() => markAll.mutate(filter)}><CheckCheck aria-hidden="true" />Mark all read</Button>
            <Button variant="secondary" onClick={() => setConfirmClear(true)}><Trash2 aria-hidden="true" />Clear all</Button>
            <Button asChild variant="ghost" size="icon"><Link to={paths.notificationSettings} aria-label="Notification settings"><Settings aria-hidden="true" /></Link></Button>
          </>
        }
      />

      <PushPrompt />

      <div className="mb-4 grid gap-3">
        <div role="group" aria-label="Filter by type" className="flex flex-wrap gap-2">
          {FILTERS.map((f) => (
            <Button key={f.value || 'all'} size="sm" variant={filter === f.value ? 'primary' : 'secondary'} aria-pressed={filter === f.value} onClick={() => update({ type: f.value })}>{f.label}</Button>
          ))}
        </div>
        <label className="flex items-center gap-2 text-sm">
          <Checkbox checked={unreadOnly} onCheckedChange={(c) => update({ unread: c === true })} />
          Unread only
        </label>
      </div>

      <QueryBoundary
        query={query}
        isEmpty={(rows) => rows.length === 0}
        empty={<EmptyState icon={Bell} title={unreadOnly ? 'Nothing unread' : 'No notifications'} description={filter || unreadOnly ? 'Try another filter.' : 'Likes, comments, requests and mentions will show up here.'} />}
      >
        {(rows) => (
          <>
            <ul className="grid gap-2" aria-label="Notifications">{rows.map((n) => <NotificationRow key={n.id} n={n} />)}</ul>
            <div className="mt-4"><LoadMore hasMore={!!query.hasNextPage} loading={query.isFetchingNextPage} onLoadMore={() => void query.fetchNextPage()} /></div>
          </>
        )}
      </QueryBoundary>

      <ConfirmDialog
        open={confirmClear}
        onOpenChange={setConfirmClear}
        title="Clear all notifications?"
        description="Every notification is deleted. This can't be undone."
        confirmLabel="Clear all"
        tone="danger"
        onConfirm={async () => { await clearAll.mutateAsync() }}
      />
    </>
  )
}
