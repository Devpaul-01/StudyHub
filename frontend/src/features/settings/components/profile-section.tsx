import { zodResolver } from '@hookform/resolvers/zod'
import { useForm, useWatch } from 'react-hook-form'
import { z } from 'zod'
import { Button } from '@/components/ui/button'
import { Field } from '@/components/ui/field'
import { FormError } from '@/components/ui/form-error'
import { Input, Textarea } from '@/components/ui/input'
import { Select } from '@/components/ui/select'
import { applyApiErrors } from '@/lib/forms'
import { useState } from 'react'
import { useUpdateProfile } from '../hooks/use-settings'
import { CLASS_LEVELS, LIMITS, type MyProfile } from '../types'
import { SectionCard } from './section-card'

const schema = z.object({
  name: z.string().trim().min(LIMITS.name.min, `Name must be at least ${LIMITS.name.min} characters`).max(LIMITS.name.max, `Name must be at most ${LIMITS.name.max} characters`),
  bio: z.string().max(LIMITS.bio, `Bio must be at most ${LIMITS.bio} characters`),
  department: z.string().trim().min(1, 'Enter your department').max(LIMITS.department),
  class_level: z.string().min(1, 'Choose your class level'),
})
type Values = z.infer<typeof schema>

export function ProfileSection({ profile }: { profile: MyProfile }) {
  const update = useUpdateProfile()
  const [formError, setFormError] = useState<string>()
  const defaults: Values = { name: profile.name, bio: profile.bio ?? '', department: profile.department ?? '', class_level: profile.class_level ?? '' }
  const form = useForm<Values>({ resolver: zodResolver(schema), defaultValues: defaults })
  const { register, handleSubmit, formState, control, setValue } = form
  const bioLength = useWatch({ control, name: 'bio' }).length
  const classLevel = useWatch({ control, name: 'class_level' })

  // An older account may hold a class level outside the current list ("300L"); keep it selectable until changed.
  const levels: string[] = [...CLASS_LEVELS]
  if (profile.class_level && !levels.includes(profile.class_level)) levels.unshift(profile.class_level)

  async function onSubmit(values: Values) {
    setFormError(undefined)
    // The server only changes the keys it receives, so send just what the person edited.
    const changed = Object.fromEntries(Object.entries(values).filter(([k]) => formState.dirtyFields[k as keyof Values])) as Partial<Values>
    if (Object.keys(changed).length === 0) return
    try {
      await update.mutateAsync(changed)
      form.reset(values)
    } catch (e) {
      setFormError(applyApiErrors(form, e))
    }
  }

  return (
    <SectionCard title="Profile" description="Shown on your public profile.">
      <form onSubmit={handleSubmit(onSubmit)} className="grid grid-cols-1 gap-4" noValidate>
        <FormError message={formError} />
        <Field label="Name" required error={formState.errors.name?.message}>
          <Input autoComplete="name" {...register('name')} />
        </Field>
        <Field label="Bio" error={formState.errors.bio?.message} hint={`${bioLength}/${LIMITS.bio}`}>
          <Textarea rows={4} {...register('bio')} />
        </Field>
        <Field label="Department" required error={formState.errors.department?.message}>
          <Input {...register('department')} />
        </Field>
        <Field label="Class level" required error={formState.errors.class_level?.message}>
          <Select
            value={classLevel}
            onValueChange={(v) => setValue('class_level', v, { shouldDirty: true, shouldValidate: true })}
            options={levels.map((l) => ({ value: l, label: l }))}
            placeholder="Choose a level"
          />
        </Field>
        <div>
          <Button type="submit" loading={update.isPending} disabled={!formState.isDirty}>Save changes</Button>
        </div>
      </form>
    </SectionCard>
  )
}
