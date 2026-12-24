import { zodResolver } from '@hookform/resolvers/zod'
import { useForm, useWatch } from 'react-hook-form'
import { z } from 'zod'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Dialog, DialogContent } from '@/components/ui/dialog'
import { Field, Label } from '@/components/ui/field'
import { FormError } from '@/components/ui/form-error'
import { Input, Textarea } from '@/components/ui/input'
import { Select } from '@/components/ui/select'
import { applyApiErrors } from '@/lib/forms'
import { useState } from 'react'
import { fromLocalInput, toLocalInput } from '../due-date'
import { useCreateAssignment, useUpdateAssignment } from '../hooks/use-homework'
import { DIFFICULTIES, type Assignment } from '../types'

const schema = z.object({
  title: z.string().trim().min(1, 'Give the assignment a title').max(200, 'Keep the title under 200 characters'),
  subject: z.string().trim().max(100, 'Keep the subject under 100 characters'),
  description: z.string().max(2000, 'Keep the description under 2000 characters'),
  due_date: z.string().min(1, 'Choose a due date'),
  difficulty: z.enum(DIFFICULTIES),
  estimated_hours: z.string().refine((v) => v === '' || (Number(v) > 0 && Number(v) <= 200), 'Enter hours between 0 and 200'),
  share_for_help: z.boolean(),
})
type Values = z.infer<typeof schema>

const isInThePast = (local: string) => new Date(local).getTime() <= Date.now()

interface Props {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** Present when editing. */
  assignment?: Assignment
}

export function AssignmentFormDialog({ open, onOpenChange, assignment }: Props) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent title={assignment ? 'Edit assignment' : 'New assignment'} description="Due dates are shown in your local time.">
        <AssignmentForm assignment={assignment} onDone={() => onOpenChange(false)} />
      </DialogContent>
    </Dialog>
  )
}

function AssignmentForm({ assignment, onDone }: { assignment?: Assignment; onDone: () => void }) {
  const create = useCreateAssignment()
  const update = useUpdateAssignment()
  const [formError, setFormError] = useState<string>()
  const form = useForm<Values>({
    resolver: zodResolver(schema),
    defaultValues: {
      title: assignment?.title ?? '',
      subject: assignment?.subject ?? '',
      description: assignment?.description ?? '',
      due_date: toLocalInput(assignment?.due_date),
      difficulty: (DIFFICULTIES as readonly string[]).includes(assignment?.difficulty ?? '') ? (assignment?.difficulty as Values['difficulty']) : 'medium',
      estimated_hours: assignment?.estimated_hours != null ? String(assignment.estimated_hours) : '',
      share_for_help: false,
    },
  })
  const { register, handleSubmit, formState, control, setValue } = form
  const difficulty = useWatch({ control, name: 'difficulty' })
  const share = useWatch({ control, name: 'share_for_help' })
  const pending = create.isPending || update.isPending

  async function onSubmit(v: Values) {
    setFormError(undefined)
    if (!assignment && isInThePast(v.due_date)) {
      form.setError('due_date', { message: 'Choose a time in the future' })
      return
    }
    const body = {
      title: v.title.trim(),
      subject: v.subject.trim(),
      description: v.description.trim(),
      due_date: fromLocalInput(v.due_date),
      difficulty: v.difficulty,
      estimated_hours: v.estimated_hours === '' ? null : Number(v.estimated_hours),
    }
    try {
      if (assignment) await update.mutateAsync({ id: assignment.id, body })
      else await create.mutateAsync({ ...body, share_for_help: v.share_for_help })
      onDone()
    } catch (e) {
      setFormError(applyApiErrors(form, e))
    }
  }

  return (
    <form onSubmit={handleSubmit(onSubmit)} className="grid grid-cols-1 gap-4 overflow-y-auto px-5 pb-5" noValidate>
      <FormError message={formError} />
      <Field label="Title" required error={formState.errors.title?.message}>
        <Input {...register('title')} />
      </Field>
      <Field label="Subject" error={formState.errors.subject?.message}>
        <Input placeholder="e.g. Calculus" {...register('subject')} />
      </Field>
      <Field label="Description" error={formState.errors.description?.message}>
        <Textarea rows={3} {...register('description')} />
      </Field>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <Field label="Due" required error={formState.errors.due_date?.message}>
          <Input type="datetime-local" {...register('due_date')} />
        </Field>
        <Field label="Difficulty">
          <Select value={difficulty} onValueChange={(v) => setValue('difficulty', v as Values['difficulty'], { shouldDirty: true })} options={DIFFICULTIES.map((d) => ({ value: d, label: d.charAt(0).toUpperCase() + d.slice(1) }))} />
        </Field>
      </div>
      <Field label="Estimated hours" error={formState.errors.estimated_hours?.message}>
        <Input inputMode="decimal" placeholder="Optional" {...register('estimated_hours')} />
      </Field>
      {assignment ? null : (
        <div className="flex items-start gap-2">
          <Checkbox id="share-for-help" checked={share} onCheckedChange={(c) => setValue('share_for_help', c === true)} />
          <div className="grid grid-cols-1 gap-0.5">
            <Label htmlFor="share-for-help">Ask my connections for help</Label>
            <p className="text-sm text-muted">They’ll see this assignment in their help feed.</p>
          </div>
        </div>
      )}
      <div className="flex justify-end gap-2">
        <Button type="button" variant="ghost" onClick={onDone}>Cancel</Button>
        <Button type="submit" loading={pending}>{assignment ? 'Save changes' : 'Add assignment'}</Button>
      </div>
    </form>
  )
}
