import { Flame, Users } from 'lucide-react'
import type { ReactNode } from 'react'
import { Link } from 'react-router'
import { paths } from '@/app/paths'
import { UserAvatar } from '@/components/ui/avatar'
import { Badge } from '@/components/ui/badge'
import { Card } from '@/components/ui/card'

interface ThreadCardProps {
  thread: {
    id: number
    title: string
    avatar: string | null
    description?: string | null
    department?: string | null
    tags?: string[] | null
    member_count: number
    max_members: number
    reasons?: string[]
    trending?: boolean
  }
  /** Right side of the header (an unread badge, a role). */
  aside?: ReactNode
  /** Extra content under the description (a last-message preview, an invite note). */
  children?: ReactNode
  actions?: ReactNode
}

/** The shared look of a thread in every list: avatar, title, size, topic chips and actions. */
export function ThreadCard({ thread, aside, children, actions }: ThreadCardProps) {
  const chips = [...(thread.reasons ?? []), ...(thread.tags ?? [])].slice(0, 5)
  return (
    <Card className="grid gap-3 p-4">
      <div className="flex items-start gap-3">
        <UserAvatar name={thread.title} src={thread.avatar} size="md" />
        <div className="grid min-w-0 flex-1 gap-0.5">
          <Link to={paths.thread(thread.id)} className="truncate font-bold hover:underline">{thread.title}</Link>
          <p className="flex flex-wrap items-center gap-x-2 text-sm text-muted">
            <span className="inline-flex items-center gap-1"><Users className="size-4" aria-hidden="true" />{thread.member_count}/{thread.max_members} members</span>
            {thread.department ? <span>{thread.department}</span> : null}
            {thread.trending ? <Badge tone="warning"><Flame className="size-3" aria-hidden="true" />Trending</Badge> : null}
          </p>
        </div>
        {aside}
      </div>
      {thread.description ? <p className="line-clamp-2 text-sm break-words">{thread.description}</p> : null}
      {chips.length > 0 ? (
        <ul className="flex flex-wrap gap-1.5" aria-label="Topics">
          {chips.map((c) => <li key={c}><Badge tone="neutral">{c}</Badge></li>)}
        </ul>
      ) : null}
      {children}
      {actions ? <div className="flex flex-wrap items-center gap-2">{actions}</div> : null}
    </Card>
  )
}
