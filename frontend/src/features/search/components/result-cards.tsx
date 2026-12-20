import { Lock, Users } from 'lucide-react'
import { Link } from 'react-router'
import { paths } from '@/app/paths'
import { UserAvatar } from '@/components/ui/avatar'
import { Badge } from '@/components/ui/badge'
import { Card, CardBody } from '@/components/ui/card'
import type { PersonResult, ThreadResult } from '../api'

export function PersonResultCard({ person }: { person: PersonResult }) {
  const line = [person.department, person.class_level].filter(Boolean).join(' · ')
  const body = (
    <CardBody className="flex items-start gap-3">
      <UserAvatar name={person.name} src={person.avatar} />
      <div className="grid min-w-0 flex-1 gap-1">
        <p className="truncate font-semibold">
          {person.name} {person.username ? <span className="font-normal text-muted">@{person.username}</span> : null}
        </p>
        {line ? <p className="truncate text-sm text-muted">{line}</p> : null}
        {person.bio ? <p className="line-clamp-2 text-sm break-words">{person.bio}</p> : null}
        <div className="flex flex-wrap gap-1.5">
          {person.reputation_level ? <Badge>{person.reputation_level}</Badge> : null}
          {person.connection_status === 'accepted' ? <Badge tone="success">Connected</Badge> : null}
          {person.connection_status === 'pending' ? <Badge tone="warning">Request pending</Badge> : null}
          {person.skills.slice(0, 3).map((s) => (
            <Badge key={s} tone="primary">
              {s}
            </Badge>
          ))}
        </div>
      </div>
    </CardBody>
  )
  return <Card>{person.username ? <Link to={paths.profile(person.username)} className="block rounded-lg hover:bg-sunken/50">{body}</Link> : body}</Card>
}

export function ThreadResultCard({ thread }: { thread: ThreadResult }) {
  return (
    <Card>
      <Link to={paths.thread(thread.id)} className="block rounded-lg hover:bg-sunken/50">
        <CardBody className="grid gap-1.5">
          <div className="flex items-start gap-2">
            <h3 className="min-w-0 flex-1 font-bold break-words">{thread.title}</h3>
            {thread.is_member ? <Badge tone="success">Joined</Badge> : null}
          </div>
          {thread.description ? <p className="line-clamp-2 text-sm break-words text-muted">{thread.description}</p> : null}
          <div className="flex flex-wrap items-center gap-2 text-sm text-muted">
            <span className="inline-flex items-center gap-1">
              <Users className="size-4" aria-hidden="true" /> {thread.member_count} / {thread.max_members}
            </span>
            {thread.department ? <span>· {thread.department}</span> : null}
            {!thread.is_open ? (
              <Badge>
                <Lock aria-hidden="true" /> Closed
              </Badge>
            ) : !thread.has_space ? (
              <Badge tone="warning">Full</Badge>
            ) : null}
          </div>
        </CardBody>
      </Link>
    </Card>
  )
}
