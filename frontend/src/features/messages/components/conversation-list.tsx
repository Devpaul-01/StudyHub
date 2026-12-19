import { MessageSquare } from 'lucide-react'
import { useState } from 'react'
import { Link } from 'react-router'
import { paths } from '@/app/paths'
import { QueryBoundary } from '@/components/feedback/query-boundary'
import { UserAvatar } from '@/components/ui/avatar'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { EmptyState } from '@/components/ui/empty-state'
import { SearchInput } from '@/components/ui/search-input'
import { cn } from '@/lib/cn'
import { formatRelativeTime } from '@/lib/format'
import { useConversationRows } from '../hooks/use-conversations'
import type { Conversation } from '../types'

function Row({ c, active }: { c: Conversation; active: boolean }) {
  const last = c.last_message
  const preview = !last ? 'Say hello' : last.is_deleted ? 'Message deleted' : `${last.from_me ? 'You: ' : ''}${last.preview}`
  return (
    <Link
      to={paths.conversation(c.partner.id)}
      aria-current={active ? 'page' : undefined}
      className={cn('flex items-center gap-3 rounded-md px-3 py-2.5 hover:bg-sunken', active && 'bg-sunken')}
    >
      <span className="relative shrink-0">
        <UserAvatar name={c.partner.name} src={c.partner.avatar} size="md" />
        {c.partner_online ? <span className="absolute right-0 bottom-0 size-3 rounded-full border-2 border-surface bg-success"><span className="sr-only">Online</span></span> : null}
      </span>
      <span className="grid min-w-0 flex-1 gap-0.5">
        <span className="flex items-baseline justify-between gap-2">
          <span className={cn('truncate', c.unread_count > 0 ? 'font-bold' : 'font-semibold')}>{c.partner.name}</span>
          {last?.sent_at ? <time dateTime={last.sent_at} className="shrink-0 text-xs text-muted">{formatRelativeTime(last.sent_at)}</time> : null}
        </span>
        <span className="flex items-center justify-between gap-2">
          <span className={cn('truncate text-sm', c.unread_count > 0 ? 'text-fg' : 'text-muted')}>
            {c.is_blocked_by_me ? 'Blocked' : preview}
          </span>
          {c.unread_count > 0 ? <Badge tone="primary" aria-label={`${c.unread_count} unread`}>{c.unread_count > 99 ? '99+' : c.unread_count}</Badge> : null}
        </span>
      </span>
    </Link>
  )
}

export function ConversationList({ activePartnerId }: { activePartnerId?: number }) {
  const query = useConversationRows()
  const [term, setTerm] = useState('')
  const needle = term.trim().toLowerCase()

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="p-3">
        <SearchInput value={term} onValueChange={setTerm} placeholder="Search conversations" aria-label="Search conversations" />
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-2">
        <QueryBoundary
          query={query}
          isEmpty={(rows) => rows.length === 0}
          empty={
            <EmptyState
              icon={MessageSquare}
              title="No conversations yet"
              description="You can message people once you are connected."
              action={<Button asChild><Link to={paths.connections}>Find connections</Link></Button>}
            />
          }
        >
          {(rows) => {
            const shown = rows.filter((c) => !needle || c.partner.name.toLowerCase().includes(needle) || c.partner.username.toLowerCase().includes(needle))
            if (shown.length === 0) return <p className="p-4 text-center text-sm text-muted">Nobody matches "{term}".</p>
            return (
              <ul aria-label="Conversations" className="grid gap-0.5">
                {shown.map((c) => <li key={c.partner.id}><Row c={c} active={c.partner.id === activePartnerId} /></li>)}
              </ul>
            )
          }}
        </QueryBoundary>
      </div>
    </div>
  )
}
