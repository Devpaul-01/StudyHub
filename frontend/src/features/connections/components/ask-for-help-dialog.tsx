import { zodResolver } from '@hookform/resolvers/zod'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { useForm } from 'react-hook-form'
import { useNavigate } from 'react-router'
import { toast } from 'sonner'
import { paths } from '@/app/paths'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent } from '@/components/ui/dialog'
import { Field } from '@/components/ui/field'
import { FormError } from '@/components/ui/form-error'
import { Input, Textarea } from '@/components/ui/input'
import { applyApiErrors } from '@/lib/forms'
import { broadcastHelpRequest, helpKeys } from '../api'
import { askForHelpSchema, MESSAGE_MAX, SUBJECT_MAX, type AskForHelpValues } from '../schemas'

interface Props {
  open: boolean
  onOpenChange: (open: boolean) => void
}

/** Broadcast a help request to the most relevant connections. Posting again replaces your active request. */
export function AskForHelpDialog({ open, onOpenChange }: Props) {
  const navigate = useNavigate()
  const qc = useQueryClient()
  const [formError, setFormError] = useState<string>()
  const form = useForm<AskForHelpValues>({ resolver: zodResolver(askForHelpSchema), defaultValues: { subject: '', message: '' } })
  const send = useMutation({ mutationFn: broadcastHelpRequest, meta: { errorToast: false } })
  const { errors } = form.formState

  const onSubmit = form.handleSubmit(async (values) => {
    setFormError(undefined)
    try {
      const result = await send.mutateAsync({ subject: values.subject, message: values.message || undefined })
      await qc.invalidateQueries({ queryKey: helpKeys.all })
      toast.success(result.notified_count > 0 ? `Sent to ${result.notified_count} ${result.notified_count === 1 ? 'connection' : 'connections'}` : 'Request created')
      form.reset()
      onOpenChange(false)
      navigate(paths.helpRequest(result.help_request_id))
    } catch (e) {
      setFormError(applyApiErrors(form, e))
    }
  })

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        title="Ask your connections for help"
        description="We notify the connections best placed to help. The request stays open for two hours, and posting a new one replaces it."
        footer={
          <>
            <Button variant="secondary" onClick={() => onOpenChange(false)}>Cancel</Button>
            <Button type="submit" form="ask-for-help" loading={send.isPending}>Send request</Button>
          </>
        }
      >
        <form id="ask-for-help" onSubmit={onSubmit} noValidate className="grid gap-4">
          <FormError message={formError} />
          <Field label="Subject" required error={errors.subject?.message}>
            <Input maxLength={SUBJECT_MAX} placeholder="e.g. Organic chemistry mechanisms" {...form.register('subject')} />
          </Field>
          <Field label="Details" hint="Optional. What have you tried so far?" error={errors.message?.message}>
            <Textarea rows={4} maxLength={MESSAGE_MAX} {...form.register('message')} />
          </Field>
        </form>
      </DialogContent>
    </Dialog>
  )
}
