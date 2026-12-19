import { Check, CheckCheck, File as FileIcon, MoreHorizontal, RefreshCw, Smile, Trash2 } from 'lucide-react'
import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { ConfirmDialog } from '@/components/ui/confirm-dialog'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { useCurrentUser } from '@/core/auth/use-auth'
import { cn } from '@/lib/cn'
import { formatBytes, parseServerDate } from '@/lib/format'
import { useDeleteMessage, useReact } from '../hooks/use-message-actions'
import { REACTIONS, type ReactionKey, type Resource, type ThreadMessage } from '../types'

const timeOnly = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' })
const clock = (value: string | null) => {
  const d = parseServerDate(value)
  return d ? timeOnly.format(d) : ''
}

function Attachment({ resource }: { resource: Resource }) {
  const name = resource.filename ?? 'Attachment'
  if (resource.type === 'image') {
    return (
      <a href={resource.url} target="_blank" rel="noopener noreferrer" className="block overflow-hidden rounded-md">
        <img src={resource.url} alt={name} loading="lazy" className="max-h-64 max-w-full object-cover" />
      </a>
    )
  }
  if (resource.type === 'video') return <video src={resource.url} controls preload="metadata" className="max-h-64 max-w-full rounded-md" aria-label={name} />
  if (resource.type === 'audio') return <audio src={resource.url} controls preload="none" className="max-w-full" aria-label={name} />
  return (
    <a href={resource.url} target="_blank" rel="noopener noreferrer" className="flex items-center gap-2 rounded-md border border-line bg-surface p-2 text-fg hover:bg-sunken">
      <FileIcon className="size-5 shrink-0 text-muted" aria-hidden="true" />
      <span className="min-w-0 flex-1 truncate text-sm">{name}</span>
      {resource.size ? <span className="shrink-0 text-xs text-muted">{formatBytes(resource.size)}</span> : null}
    </a>
  )
}

interface Props {
  message: ThreadMessage
  partnerId: number
  onRetry: (tempId: string) => void
  onDiscard: (tempId: string) => void
  onReport: (messageId: number) => void
}

export function MessageBubble({ message: m, partnerId, onRetry, onDiscard, onReport }: Props) {
  const me = useCurrentUser()
  const react = useReact()
  const remove = useDeleteMessage(partnerId)
  const [confirm, setConfirm] = useState<'everyone' | null>(null)
  const mine = m.from_me
  const confirmed = !m.local
  const reactions = Object.entries(m.reactions).filter(([, r]) => r.count > 0)

  if (m.is_deleted) {
    return (
      <li className={cn('flex', mine ? 'justify-end' : 'justify-start')}>
        <p className="rounded-lg border border-line px-3 py-2 text-sm text-muted italic">This message was deleted</p>
      </li>
    )
  }

  return (
    <li className={cn('group flex flex-col gap-1', mine ? 'items-end' : 'items-start')}>
      <div className={cn('flex max-w-[85%] items-end gap-1', mine && 'flex-row-reverse')}>
        <div className={cn('grid min-w-0 gap-2 rounded-lg px-3 py-2', mine ? 'bg-primary text-primary-fg' : 'bg-sunken text-fg', m.local === 'failed' && 'opacity-70')}>
          {m.resources.map((r, i) => <Attachment key={r.id ?? `${r.url}-${i}`} resource={r} />)}
          {m.body ? <p className="break-words whitespace-pre-wrap">{m.body}</p> : null}
        </div>

        {confirmed ? (
          <div className="flex shrink-0">
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="ghost" size="sm" className="size-8 px-0" aria-label="Add reaction"><Smile aria-hidden="true" /></Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align={mine ? 'end' : 'start'} className="grid grid-cols-5 gap-1 p-1">
                {(Object.keys(REACTIONS) as ReactionKey[]).map((key) => (
                  <DropdownMenuItem key={key} aria-label={`React with ${key.replace('_', ' ')}`} className="justify-center px-0 text-lg" onSelect={() => react(m.id, key, !!m.reactions[key]?.users.includes(me.id))}>
                    {REACTIONS[key]}
                  </DropdownMenuItem>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="ghost" size="sm" className="size-8 px-0" aria-label="Message actions"><MoreHorizontal aria-hidden="true" /></Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align={mine ? 'end' : 'start'}>
                <DropdownMenuItem onSelect={() => remove.mutate({ id: m.id, forEveryone: false })}><Trash2 aria-hidden="true" />Delete for me</DropdownMenuItem>
                {mine ? <DropdownMenuItem tone="danger" onSelect={() => setConfirm('everyone')}><Trash2 aria-hidden="true" />Delete for everyone</DropdownMenuItem> : <DropdownMenuItem tone="danger" onSelect={() => onReport(m.id)}>Report</DropdownMenuItem>}
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        ) : null}
      </div>

      {reactions.length > 0 ? (
        <ul className="flex flex-wrap gap-1" aria-label="Reactions">
          {reactions.map(([key, r]) => {
            const picked = r.users.includes(me.id)
            const emoji = REACTIONS[key as ReactionKey] ?? key
            return (
              <li key={key}>
                <button type="button" aria-pressed={picked} aria-label={`${key.replace('_', ' ')}, ${r.count}`} onClick={() => react(m.id, key as ReactionKey, picked)} className={cn('tabular rounded-full border px-2 py-0.5 text-xs', picked ? 'border-primary bg-primary-soft text-primary' : 'border-line bg-surface')}>
                  {emoji} {r.count}
                </button>
              </li>
            )
          })}
        </ul>
      ) : null}

      <p className="flex items-center gap-2 text-xs text-muted">
        {m.local === 'failed' ? (
          <>
            <span className="text-danger" role="alert">{m.error ?? 'Not sent'}</span>
            <button type="button" className="inline-flex items-center gap-1 font-semibold text-primary" onClick={() => m.client_temp_id && onRetry(m.client_temp_id)}><RefreshCw className="size-3" aria-hidden="true" />Retry</button>
            <button type="button" className="font-semibold" onClick={() => m.client_temp_id && onDiscard(m.client_temp_id)}>Delete</button>
          </>
        ) : m.local === 'sending' ? (
          <span>Sending…</span>
        ) : (
          <>
            <time dateTime={m.sent_at ?? undefined}>{clock(m.sent_at)}</time>
            {mine ? (m.is_read ? <><CheckCheck className="size-3.5 text-primary" aria-hidden="true" /><span className="sr-only">Read</span></> : <><Check className="size-3.5" aria-hidden="true" /><span className="sr-only">Sent</span></>) : null}
          </>
        )}
      </p>

      <ConfirmDialog
        open={confirm === 'everyone'}
        onOpenChange={(o) => !o && setConfirm(null)}
        title="Delete for everyone?"
        description="The message is removed for both of you. This can't be undone."
        confirmLabel="Delete"
        tone="danger"
        onConfirm={async () => { await remove.mutateAsync({ id: m.id, forEveryone: true }) }}
      />
    </li>
  )
}
