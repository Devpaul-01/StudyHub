import { FileText } from 'lucide-react'
import { useEffect, useRef } from 'react'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/cn'
import { formatDateTime } from '@/lib/format'
import type { PendingTurn } from '../hooks/use-chat'
import type { Attachment, ChatMessage, MessageContent } from '../types'
import { RichText } from './rich-text'

export function contentText(content: MessageContent): string {
  if (typeof content === 'string') return content
  return content.map((p) => (typeof p.text === 'string' ? p.text : '')).filter(Boolean).join('\n')
}

function Attachments({ items }: { items: Attachment[] }) {
  if (items.length === 0) return null
  return (
    <ul className="mt-2 flex flex-wrap gap-2">
      {items.map((a) => (
        <li key={a.url}>
          {a.type === 'image' ? (
            <a href={a.url} target="_blank" rel="noreferrer noopener">
              <img src={a.url} alt={a.filename} className="max-h-40 rounded-md border border-line" loading="lazy" />
            </a>
          ) : (
            <a href={a.url} target="_blank" rel="noreferrer noopener" className="inline-flex items-center gap-1.5 rounded-md border border-line px-2 py-1 text-sm hover:bg-sunken">
              <FileText className="size-4" aria-hidden="true" /> {a.filename}
            </a>
          )}
        </li>
      ))}
    </ul>
  )
}

function Bubble({ role, children, label }: { role: 'user' | 'assistant'; children: React.ReactNode; label: string }) {
  const mine = role === 'user'
  return (
    <li className={cn('flex', mine ? 'justify-end' : 'justify-start')}>
      <div className={cn('min-w-0 max-w-[min(42rem,90%)] break-words rounded-lg px-4 py-3 text-sm', mine ? 'bg-primary text-primary-fg' : 'border border-line bg-surface')}>
        <p className="sr-only">{label}</p>
        {children}
      </div>
    </li>
  )
}

interface Props {
  messages: ChatMessage[]
  pending: PendingTurn | undefined
  hasEarlier: boolean
  loadingEarlier: boolean
  onLoadEarlier: () => void
}

/** The transcript. Sticks to the bottom while a reply streams unless the reader has scrolled up. */
export function MessageList({ messages, pending, hasEarlier, loadingEarlier, onLoadEarlier }: Props) {
  const scroller = useRef<HTMLDivElement>(null)
  const stick = useRef(true)

  const onScroll = () => {
    const el = scroller.current
    if (el) stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80
  }
  const streamed = pending?.assistantText.length ?? 0
  useEffect(() => {
    const el = scroller.current
    if (el && stick.current) el.scrollTop = el.scrollHeight
  }, [messages.length, streamed, pending?.userText])

  return (
    <div ref={scroller} onScroll={onScroll} className="min-h-0 flex-1 overflow-y-auto px-4 py-4">
      <div className="mx-auto grid max-w-3xl gap-4">
        {hasEarlier ? (
          <div className="flex justify-center">
            <Button variant="ghost" size="sm" loading={loadingEarlier} onClick={onLoadEarlier}>Load earlier messages</Button>
          </div>
        ) : null}
        <ul className="grid grid-cols-1 gap-4" aria-label="Conversation">
          {messages.map((m, i) => (
            <Bubble key={`${m.timestamp}-${i}`} role={m.role} label={m.role === 'user' ? 'You said' : 'Learnora said'}>
              {m.role === 'user' && m.is_continue ? <p className="italic">Continue</p> : <RichText text={contentText(m.content)} />}
              <Attachments items={m.attachments ?? []} />
              <p className={cn('mt-2 text-xs', m.role === 'user' ? 'text-primary-fg/80' : 'text-muted')}>
                {formatDateTime(m.timestamp)}
                {m.role === 'assistant' && m.is_complete === false ? ' · reply was cut short' : ''}
              </p>
            </Bubble>
          ))}
          {pending && !pending.isContinue ? (
            <Bubble role="user" label="You said">
              <RichText text={pending.userText} />
              {pending.fileNames.length > 0 ? <p className="mt-2 text-xs text-primary-fg/80">{pending.fileNames.join(', ')}</p> : null}
            </Bubble>
          ) : null}
          {pending ? (
            <Bubble role="assistant" label="Learnora is replying">
              {pending.assistantText ? <RichText text={pending.assistantText} /> : <p className="text-muted">Thinking…</p>}
            </Bubble>
          ) : null}
        </ul>
      </div>
    </div>
  )
}
