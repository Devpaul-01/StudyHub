import { Clock, LogIn } from 'lucide-react'
import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent } from '@/components/ui/dialog'
import { Field } from '@/components/ui/field'
import { Textarea } from '@/components/ui/input'
import { useJoinThread } from '../hooks/use-thread-actions'

const MESSAGE_MAX = 500 // _MAX_JOIN_MESSAGE_LEN in routes/student/threads/membership.py

interface Props {
  thread: { id: number; title: string; member_count: number; max_members: number; requires_approval?: boolean; has_pending_request?: boolean; is_full?: boolean }
  size?: 'sm' | 'md'
}

/** Join an open thread, or ask to join when the owner approves members. */
export function JoinThreadButton({ thread, size = 'sm' }: Props) {
  const join = useJoinThread()
  const [asking, setAsking] = useState(false)
  const [message, setMessage] = useState('')
  const full = thread.is_full ?? thread.member_count >= thread.max_members

  if (thread.has_pending_request) return <Button size={size} variant="secondary" disabled><Clock aria-hidden="true" />Requested</Button>
  if (full) return <Button size={size} variant="secondary" disabled>Full</Button>

  const send = () => join.mutate({ threadId: thread.id, message: message.trim() || undefined }, { onSuccess: () => { setAsking(false); setMessage('') } })

  if (!thread.requires_approval) {
    return <Button size={size} loading={join.isPending} onClick={() => join.mutate({ threadId: thread.id })}><LogIn aria-hidden="true" />Join</Button>
  }
  return (
    <>
      <Button size={size} onClick={() => setAsking(true)}><LogIn aria-hidden="true" />Request to join</Button>
      <Dialog open={asking} onOpenChange={setAsking}>
        <DialogContent
          title={`Join "${thread.title}"`}
          description="The owner approves new members. A short note helps them say yes."
          footer={
            <>
              <Button variant="secondary" onClick={() => setAsking(false)}>Cancel</Button>
              <Button loading={join.isPending} onClick={send}>Send request</Button>
            </>
          }
        >
          <Field label="Message" hint="Optional">
            <Textarea rows={3} maxLength={MESSAGE_MAX} value={message} onChange={(e) => setMessage(e.target.value)} />
          </Field>
        </DialogContent>
      </Dialog>
    </>
  )
}
