import type { ReactNode } from 'react'
import { Link } from 'react-router'
import { paths } from '@/app/paths'
import { Badge } from '@/components/ui/badge'
import { Card } from '@/components/ui/card'
import { UserAvatar } from '@/components/ui/avatar'
import type { ConnectionUser } from '../types'

interface PersonCardProps {
  user: ConnectionUser
  /** Extra line under the name, e.g. "Mutual connections: 3". */
  detail?: ReactNode
  /** Subjects or reasons shown as small chips. */
  chips?: string[]
  /** Free content between the header and the actions (a request message, a hint). */
  children?: ReactNode
  /** Right side of the header: a status badge or a menu. */
  aside?: ReactNode
  /** Buttons along the bottom. */
  actions?: ReactNode
}

/** The shared look of a person in the connections lists: avatar, name, course line, chips, actions. */
export function PersonCard({ user, detail, chips, children, aside, actions }: PersonCardProps) {
  const course = [user.department, user.class_level].filter(Boolean).join(' · ')
  return (
    <Card className="grid gap-3 p-4">
      <div className="flex items-start gap-3">
        <span className="relative shrink-0">
          <UserAvatar name={user.name} src={user.avatar} size="md" />
          {user.is_online ? (
            <span className="absolute right-0 bottom-0 size-3 rounded-full border-2 border-surface bg-success">
              <span className="sr-only">Online</span>
            </span>
          ) : null}
        </span>
        <div className="grid min-w-0 flex-1 gap-0.5">
          <Link to={paths.profile(user.username)} className="truncate font-bold hover:underline">{user.name}</Link>
          <p className="truncate text-sm text-muted">@{user.username}</p>
          {course ? <p className="truncate text-sm text-muted">{course}</p> : null}
          {detail ? <p className="text-sm text-muted">{detail}</p> : null}
        </div>
        {aside}
      </div>
      {chips?.length ? (
        <ul className="flex flex-wrap gap-1.5" aria-label="Subjects">
          {chips.map((c) => (
            <li key={c}><Badge tone="neutral">{c}</Badge></li>
          ))}
        </ul>
      ) : null}
      {children}
      {actions ? <div className="flex flex-wrap items-center gap-2">{actions}</div> : null}
    </Card>
  )
}
