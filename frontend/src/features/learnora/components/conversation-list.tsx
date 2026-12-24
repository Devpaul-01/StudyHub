import { MessageSquarePlus } from 'lucide-react'
import { Link, NavLink } from 'react-router'
import { paths } from '@/app/paths'
import { Button } from '@/components/ui/button'
import { ErrorState } from '@/components/ui/error-state'
import { Skeleton } from '@/components/ui/skeleton'
import { cn } from '@/lib/cn'
import { formatRelativeTime } from '@/lib/format'
import { useConversations } from '../hooks/use-learnora'

/** On a phone `/learnora` is the conversation list, so a new chat needs its own address to show the composer. */
const NEW_CHAT = `${paths.learnora}?new`

export function ConversationList() {
  const q = useConversations()
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="p-3">
        <Button asChild className="w-full">
          <Link to={NEW_CHAT}><MessageSquarePlus aria-hidden="true" /> New chat</Link>
        </Button>
      </div>
      <nav aria-label="Conversations" className="min-h-0 flex-1 overflow-y-auto px-2 pb-3">
        {q.isPending ? (
          <div className="grid grid-cols-1 gap-2 p-1" aria-busy="true" aria-label="Loading conversations"><Skeleton className="h-12" /><Skeleton className="h-12" /><Skeleton className="h-12" /></div>
        ) : q.isError ? (
          <ErrorState compact error={q.error} onRetry={() => void q.refetch()} />
        ) : q.data.length === 0 ? (
          <p className="px-3 py-4 text-sm text-muted">No conversations yet. Ask your first question.</p>
        ) : (
          <ul className="grid grid-cols-1 gap-1">
            {q.data.map((c) => (
              <li key={c.conversation_id}>
                <NavLink
                  to={paths.learnoraConversation(c.conversation_id)}
                  className={({ isActive }) => cn('grid grid-cols-1 gap-0.5 rounded-md px-3 py-2 hover:bg-sunken', isActive && 'bg-primary-soft')}
                >
                  <span className="truncate text-sm font-semibold">{c.title || 'New conversation'}</span>
                  <span className="text-xs text-muted">
                    {formatRelativeTime(c.last_message_at ?? c.created_at)}
                    {c.is_last_message_complete ? '' : ' · unfinished reply'}
                  </span>
                </NavLink>
              </li>
            ))}
          </ul>
        )}
      </nav>
    </div>
  )
}
