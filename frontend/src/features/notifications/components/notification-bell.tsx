import { Bell } from 'lucide-react'
import { Link } from 'react-router'
import { paths } from '@/app/paths'
import { Button } from '@/components/ui/button'
import { useUnreadNotificationCount } from '../hooks/use-unread-notification-count'
import { useNotificationsRealtime } from '../realtime'

/** Header bell with the unread count. Always mounted in the shell, so it also hosts the socket wiring. */
export function NotificationBell() {
  const count = useUnreadNotificationCount() ?? 0
  useNotificationsRealtime()

  return (
    <Button asChild variant="ghost" size="icon" className="relative">
      <Link to={paths.notifications} aria-label={count > 0 ? `Notifications, ${count} unread` : 'Notifications'}>
        <Bell aria-hidden="true" />
        {count > 0 ? (
          <span aria-hidden="true" className="tabular absolute top-1 right-1 min-w-4 rounded-full bg-primary px-1 text-center text-[0.625rem] leading-4 font-bold text-primary-fg">
            {count > 99 ? '99+' : count}
          </span>
        ) : null}
      </Link>
    </Button>
  )
}
