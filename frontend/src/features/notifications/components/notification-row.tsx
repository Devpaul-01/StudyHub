import { X } from 'lucide-react'
import { useNavigate } from 'react-router'
import { cn } from '@/lib/cn'
import { formatRelativeTime } from '@/lib/format'
import { useDeleteNotification, useMarkNotificationRead } from '../hooks/use-notification-actions'
import { safeAppLink } from '../link'
import type { NotificationItem } from '../types'
import { TypeIcon } from './type-icon'

export function NotificationRow({ n }: { n: NotificationItem }) {
  const navigate = useNavigate()
  const markRead = useMarkNotificationRead()
  const remove = useDeleteNotification()
  const link = safeAppLink(n.link)

  const open = () => {
    if (!n.is_read) markRead.mutate(n.id)
    if (link) navigate(link)
  }

  return (
    <li className={cn('flex items-start gap-2 rounded-lg border p-3', n.is_read ? 'border-line bg-surface' : 'border-primary bg-primary-soft')}>
      <button type="button" onClick={open} className="flex min-w-0 flex-1 items-start gap-3 text-left" aria-label={`${n.is_read ? '' : 'Unread. '}${n.title}. ${n.body}`}>
        <span className="mt-0.5 grid size-9 shrink-0 place-items-center rounded-full bg-sunken text-muted"><TypeIcon type={n.type} className="size-5" /></span>
        <span className="grid min-w-0 gap-0.5">
          <span className={cn('break-words', !n.is_read && 'font-bold')}>{n.title}</span>
          {n.body ? <span className="text-sm break-words text-muted">{n.body}</span> : null}
          <time dateTime={n.created_at} className="text-xs text-muted">{formatRelativeTime(n.created_at)}</time>
        </span>
      </button>
      <button type="button" aria-label={`Delete notification: ${n.title}`} onClick={() => remove.mutate(n.id)} className="grid size-8 shrink-0 place-items-center rounded-md text-muted hover:bg-sunken">
        <X className="size-4" aria-hidden="true" />
      </button>
    </li>
  )
}
