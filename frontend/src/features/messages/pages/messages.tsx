import { MessageSquare } from 'lucide-react'
import { useParams } from 'react-router'
import { cn } from '@/lib/cn'
import { ConversationList } from '../components/conversation-list'
import { ConversationView } from '../components/conversation-view'

/**
 * `/messages` and `/messages/:partnerId`. Two panes from `md` up; on a phone one at a time: the list,
 * or the open conversation with a back arrow.
 */
export function MessagesPage() {
  const { partnerId } = useParams()
  const id = partnerId === undefined ? undefined : Number(partnerId)
  const open = id !== undefined && Number.isInteger(id) && id > 0

  return (
    <div className="flex min-h-0 flex-1 bg-surface md:border-x md:border-line">
      <aside aria-label="Conversations" className={cn('min-h-0 w-full flex-col border-line bg-surface md:flex md:w-80 md:shrink-0 md:border-r lg:w-96', open ? 'hidden' : 'flex')}>
        <h1 className="border-b border-line px-4 py-3 font-title text-xl">Messages</h1>
        <ConversationList activePartnerId={open ? id : undefined} />
      </aside>
      <section aria-label="Conversation" className={cn('min-h-0 min-w-0 flex-1 flex-col md:flex', open ? 'flex' : 'hidden')}>
        {open ? <ConversationView key={id} partnerId={id} /> : (
          <div className="grid flex-1 place-items-center p-6 text-center text-muted">
            <div className="grid justify-items-center gap-2"><MessageSquare className="size-8" aria-hidden="true" /><p>Choose a conversation to start.</p></div>
          </div>
        )}
      </section>
    </div>
  )
}
