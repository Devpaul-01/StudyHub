import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent } from '@/components/ui/dialog'
import { Field } from '@/components/ui/field'
import { FormError } from '@/components/ui/form-error'
import { Textarea } from '@/components/ui/input'
import { Select } from '@/components/ui/select'
import { toast } from '@/components/ui/toaster'
import { errorMessage } from '@/core/api/errors'
import { useReportPost } from '../hooks/use-post-actions'

const REASONS = [
  { value: 'spam', label: 'Spam' },
  { value: 'harassment', label: 'Harassment' },
  { value: 'inappropriate', label: 'Inappropriate content' },
  { value: 'misinformation', label: 'Misinformation' },
  { value: 'other', label: 'Something else' },
]

export function ReportDialog({ postId, open, onOpenChange }: { postId: number; open: boolean; onOpenChange: (open: boolean) => void }) {
  const [reason, setReason] = useState('spam')
  const [description, setDescription] = useState('')
  const [error, setError] = useState<string>()
  const report = useReportPost(postId)

  async function submit() {
    setError(undefined)
    try {
      const body = await report.mutateAsync({ reason, description: description.trim() || undefined })
      toast.success(body?.message ?? 'Report submitted')
      setDescription('')
      onOpenChange(false)
    } catch (e) {
      setError(errorMessage(e))
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        title="Report this post"
        description="Tell us what’s wrong. A moderator will take a look."
        footer={
          <>
            <Button variant="ghost" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button loading={report.isPending} onClick={() => void submit()}>
              Submit report
            </Button>
          </>
        }
      >
        <div className="grid gap-4">
          <FormError message={error} />
          <Field label="Reason">
            <Select value={reason} onValueChange={setReason} options={REASONS} />
          </Field>
          <Field label="Details (optional)">
            <Textarea value={description} onChange={(e) => setDescription(e.target.value)} rows={4} maxLength={2000} />
          </Field>
        </div>
      </DialogContent>
    </Dialog>
  )
}
