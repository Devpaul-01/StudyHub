import { CornerUpLeft, File as FileIcon, MoreHorizontal, Pencil, Pin, PinOff, RefreshCw, Smile, Trash2 } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'
import { UserAvatar } from '@/components/ui/avatar'
import { Button } from '@/components/ui/button'
import { ConfirmDialog } from '@/components/ui/confirm-dialog'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Textarea } from '@/components/ui/input'
import { useCurrentUser } from '@/core/auth/use-auth'
import { cn } from '@/lib/cn'
import { formatBytes, parseServerDate } from '@/lib/format'
import type { ChatAttachment, RoomMessage } from '../types'
import { useDeleteRoomMessage, useEditRoomMessage, useRoomSocketActions } from './use-room-chat'

export const QUICK_REACTIONS = ['👍', '❤️', '😂', '🔥', '🎉', '👏', '🤔', '🙏']
const EDIT_WINDOW_MS = 15 * 60 * 1000 // EDIT_WINDOW_SECONDS on the server

const timeOnly = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' })
const clock = (iso: string) => {
  const d = parseServerDate(iso)
  return d ? timeOnly.format(d) : ''
}

function Attachment({ a }: { a: ChatAttachment }) {
  const name = a.attachment_name ?? 'Attachment'
  if (a.attachment_type === 'image') {
    return <a href={a.attachment_url} target="_blank" rel="noopener noreferrer" className="block overflow-hidden rounded-md"><img src={a.attachment_url} alt={name} loading="lazy" className="max-h-64 max-w-full object-cover" /></a>
  }
  if (a.attachment_type === 'video') return <video src={a.attachment_url} controls preload="metadata" className="max-h-64 max-w-full rounded-md" aria-label={name} />
  return (
    <a href={a.attachment_url} target="_blank" rel="noopener noreferrer" className="flex items-center gap-2 rounded-md border border-line bg-surface p-2 text-fg hover:bg-sunken">
      <FileIcon className="size-5 shrink-0 text-muted" aria-hidden="true" />
      <span className="min-w-0 flex-1 truncate text-sm">{name}</span>
      {a.attachment_size ? <span className="shrink-0 text-xs text-muted">{formatBytes(a.attachment_size)}</span> : null}
    </a>
  )
}

interface Props {
  message: RoomMessage
  threadId: number
  canModerate: boolean
  onReply: (m: RoomMessage) => void
  onRetry: (tempId: string) => void
  onDiscard: (tempId: string) => void
}

export function MessageItem({ message: m, threadId, canModerate, onReply, onRetry, onDiscard }: Props) {
  const me = useCurrentUser()
  const { react, pin } = useRoomSocketActions()
  const edit = useEditRoomMessage(threadId)
  const remove = useDeleteRoomMessage(threadId)
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState(m.text_content)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const mine = m.sender_id === me.id
  const confirmed = !m.local
  const reactions = Object.values(m.reactions).filter((r) => r.count > 0)
  const canEdit = confirmed && !m.is_ai_response && (mine || canModerate)
  const canDelete = confirmed && (mine || canModerate)

  // The 15-minute window is checked when you choose Edit; the server enforces it too.
  const startEdit = () => {
    const age = Date.now() - (parseServerDate(m.sent_at)?.getTime() ?? 0)
    if (!canModerate && age > EDIT_WINDOW_MS) return void toast.error('You can only edit a message within 15 minutes of sending it.')
    setDraft(m.text_content)
    setEditing(true)
  }

  const saveEdit = () => {
    const text = draft.trim()
    if (!text || text === m.text_content) return setEditing(false)
    edit.mutate({ id: m.id, text }, { onSuccess: () => setEditing(false) })
  }

  return (
    <li className={cn('flex gap-2', mine && 'flex-row-reverse')}>
      {!mine ? <UserAvatar name={m.sender.name} src={m.sender.avatar} size="sm" /> : null}
      <div className={cn('flex min-w-0 max-w-[85%] flex-col gap-1', mine ? 'items-end' : 'items-start')}>
        {!mine ? <p className="text-xs font-semibold text-muted">{m.sender.name}{m.is_ai_response ? ' · AI' : ''}</p> : null}
        <div className={cn('flex items-end gap-1', mine && 'flex-row-reverse')}>
          <div className={cn('grid min-w-0 gap-2 rounded-lg px-3 py-2', mine ? 'bg-primary text-primary-fg' : 'bg-sunken text-fg', m.local === 'failed' && 'opacity-70')}>
            {m.reply_to ? (
              <p className={cn('truncate rounded-md border-l-2 px-2 py-1 text-xs', mine ? 'border-primary-fg bg-black/10' : 'border-line bg-surface text-muted')}>
                <span className="font-semibold">{m.reply_to.sender}</span> {m.reply_to.text}
              </p>
            ) : null}
            {m.attachments.map((a, i) => <Attachment key={`${a.attachment_url}-${i}`} a={a} />)}
            {editing ? (
              <div className="grid gap-2 text-fg">
                <Textarea rows={2} value={draft} maxLength={5000} aria-label="Edit message" onChange={(e) => setDraft(e.target.value)} />
                <div className="flex justify-end gap-2">
                  <Button size="sm" variant="secondary" onClick={() => { setEditing(false); setDraft(m.text_content) }}>Cancel</Button>
                  <Button size="sm" loading={edit.isPending} onClick={saveEdit}>Save</Button>
                </div>
              </div>
            ) : m.text_content ? <p className="break-words whitespace-pre-wrap">{m.text_content}</p> : null}
          </div>

          {confirmed && !editing ? (
            <div className="flex shrink-0">
              <DropdownMenu>
                <DropdownMenuTrigger asChild><Button variant="ghost" size="sm" className="size-8 px-0" aria-label="Add reaction"><Smile aria-hidden="true" /></Button></DropdownMenuTrigger>
                <DropdownMenuContent align={mine ? 'end' : 'start'} className="grid grid-cols-4 gap-1 p-1">
                  {QUICK_REACTIONS.map((emoji) => (
                    <DropdownMenuItem key={emoji} aria-label={`React with ${emoji}`} className="justify-center px-0 text-lg" onSelect={() => react(m.id, emoji, !!m.reactions[emoji]?.users.includes(me.id))}>{emoji}</DropdownMenuItem>
                  ))}
                </DropdownMenuContent>
              </DropdownMenu>
              <DropdownMenu>
                <DropdownMenuTrigger asChild><Button variant="ghost" size="sm" className="size-8 px-0" aria-label="Message actions"><MoreHorizontal aria-hidden="true" /></Button></DropdownMenuTrigger>
                <DropdownMenuContent align={mine ? 'end' : 'start'}>
                  <DropdownMenuItem onSelect={() => onReply(m)}><CornerUpLeft aria-hidden="true" />Reply</DropdownMenuItem>
                  {canEdit ? <DropdownMenuItem onSelect={startEdit}><Pencil aria-hidden="true" />Edit</DropdownMenuItem> : null}
                  {canModerate ? <DropdownMenuItem onSelect={() => pin(m.id, m.is_pinned)}>{m.is_pinned ? <><PinOff aria-hidden="true" />Unpin</> : <><Pin aria-hidden="true" />Pin</>}</DropdownMenuItem> : null}
                  {canDelete ? <DropdownMenuItem tone="danger" onSelect={() => setConfirmDelete(true)}><Trash2 aria-hidden="true" />Delete</DropdownMenuItem> : null}
                </DropdownMenuContent>
              </DropdownMenu>
            </div>
          ) : null}
        </div>

        {reactions.length > 0 ? (
          <ul className="flex flex-wrap gap-1" aria-label="Reactions">
            {reactions.map((r) => {
              const picked = r.users.includes(me.id)
              return (
                <li key={r.emoji}>
                  <button type="button" aria-pressed={picked} aria-label={`${r.emoji}, ${r.count}`} onClick={() => react(m.id, r.emoji, picked)} className={cn('tabular rounded-full border px-2 py-0.5 text-xs', picked ? 'border-primary bg-primary-soft text-primary' : 'border-line bg-surface')}>
                    {r.emoji} {r.count}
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
          ) : m.local === 'sending' ? <span>Sending…</span> : (
            <>
              {m.is_pinned ? <span className="inline-flex items-center gap-1"><Pin className="size-3" aria-hidden="true" />Pinned</span> : null}
              <time dateTime={m.sent_at}>{clock(m.sent_at)}</time>
              {m.is_edited ? <span>edited</span> : null}
            </>
          )}
        </p>
      </div>

      <ConfirmDialog
        open={confirmDelete}
        onOpenChange={setConfirmDelete}
        title="Delete this message?"
        description="It is removed for everyone in the thread. This can't be undone."
        confirmLabel="Delete"
        tone="danger"
        onConfirm={async () => { await remove.mutateAsync(m.id) }}
      />
    </li>
  )
}
