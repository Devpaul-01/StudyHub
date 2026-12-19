import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent } from '@/components/ui/dialog'
import { Field } from '@/components/ui/field'
import { Textarea } from '@/components/ui/input'
import { Select } from '@/components/ui/select'
import { useReportMessage } from '../hooks/use-message-actions'

// The values the server accepts (routes/student/messages.py `report_message`).
const REASONS = [
  { value: 'spam', label: 'Spam' },
  { value: 'harassment', label: 'Harassment' },
  { value: 'inappropriate', label: 'Inappropriate content' },
  { value: 'misinformation', label: 'Misinformation' },
  { value: 'other', label: 'Something else' },
]

interface Props {
  messageId: number | null
  onClose: () => void
}

export function ReportMessageDialog({ messageId, onClose }: Props) {
  const [reason, setReason] = useState('')
  const [description, setDescription] = useState('')
  const report = useReportMessage()

  const close = () => {
    setReason('')
    setDescription('')
    onClose()
  }
  const submit = () => {
    if (messageId === null || !reason) return
    report.mutate({ id: messageId, reason, description: description.trim() || undefined }, { onSuccess: close })
  }

  return (
    <Dialog open={messageId !== null} onOpenChange={(o) => !o && close()}>
      <DialogContent
        title="Report this message"
        description="Our moderators will review it. The other person is not told who reported it."
        footer={
          <>
            <Button variant="secondary" onClick={close}>Cancel</Button>
            <Button variant="danger" loading={report.isPending} disabled={!reason} onClick={submit}>Send report</Button>
          </>
        }
      >
        <div className="grid gap-4">
          <Field label="Reason" required>
            <Select aria-label="Reason" options={REASONS} value={reason} onValueChange={setReason} placeholder="Choose a reason" />
          </Field>
          <Field label="Details" hint="Optional">
            <Textarea rows={3} maxLength={2000} value={description} onChange={(e) => setDescription(e.target.value)} />
          </Field>
        </div>
      </DialogContent>
    </Dialog>
  )
}
