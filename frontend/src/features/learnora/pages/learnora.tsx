import { useParams, useSearchParams } from 'react-router'
import { cn } from '@/lib/cn'
import { ChatPane } from '../components/chat-pane'
import { ConversationList } from '../components/conversation-list'

/**
 * `/learnora` and `/learnora/:conversationId`. Desktop shows the list beside the chat; on a phone the
 * list is the `/learnora` screen and opening a conversation replaces it.
 */
export function LearnoraPage() {
  const params = useParams()
  const [search] = useSearchParams()
  const raw = Number(params.conversationId)
  const conversationId = params.conversationId !== undefined && Number.isInteger(raw) && raw > 0 ? raw : undefined
  const post = Number(search.get('post'))
  const postId = Number.isInteger(post) && post > 0 ? post : undefined
  const inConversation = params.conversationId !== undefined

  return (
    <div className="flex min-h-0 flex-1">
      <aside className={cn('w-full min-h-0 flex-col border-r border-line bg-surface lg:flex lg:w-72 lg:shrink-0', inConversation ? 'hidden' : 'flex')}>
        <ConversationList />
      </aside>
      <div className={cn('min-h-0 min-w-0 flex-1 lg:flex', inConversation ? 'flex' : 'hidden')}>
        <ChatPane key={conversationId ?? 'new'} conversationId={conversationId} postId={postId} />
      </div>
    </div>
  )
}
