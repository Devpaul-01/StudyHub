import { zodResolver } from '@hookform/resolvers/zod'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { Controller, useForm } from 'react-hook-form'
import { useNavigate, useSearchParams } from 'react-router'
import { toast } from 'sonner'
import { paths } from '@/app/paths'
import { Breadcrumbs } from '@/components/ui/breadcrumbs'
import { Button } from '@/components/ui/button'
import { Card, CardBody } from '@/components/ui/card'
import { Checkbox, Switch } from '@/components/ui/checkbox'
import { Field } from '@/components/ui/field'
import { FormError } from '@/components/ui/form-error'
import { Input, Textarea } from '@/components/ui/input'
import { PageHeader } from '@/components/ui/page-header'
import { UserAvatar } from '@/components/ui/avatar'
import { applyApiErrors } from '@/lib/forms'
import { connectionsForInvite, createThread, inviteCandidatesKey, threadKeys } from '../api'
import { createThreadSchema, DESCRIPTION_MAX, MEMBERS_DEFAULT, MEMBERS_MAX, MEMBERS_MIN, parseTags, TAG_MAX_LEN, TITLE_MAX, type CreateThreadValues } from '../schemas'

export function NewThreadPage() {
  const navigate = useNavigate()
  const qc = useQueryClient()
  const [params] = useSearchParams()
  const postId = Number(params.get('postId')) || undefined
  const [formError, setFormError] = useState<string>()
  const connections = useQuery({ queryKey: inviteCandidatesKey(), queryFn: ({ signal }) => connectionsForInvite(signal), staleTime: 5 * 60_000 })

  const form = useForm<CreateThreadValues>({
    resolver: zodResolver(createThreadSchema),
    defaultValues: { title: '', description: '', tags: '', maxMembers: String(MEMBERS_DEFAULT), requiresApproval: true, memberIds: [] },
  })
  const { errors, isSubmitting } = form.formState
  const create = useMutation({ mutationFn: (values: CreateThreadValues) => createThread({
    title: values.title,
    description: values.description || undefined,
    tags: parseTags(values.tags),
    max_members: Number(values.maxMembers),
    requires_approval: values.requiresApproval,
    member_ids: values.memberIds,
  }, postId), meta: { errorToast: false } })

  const onSubmit = form.handleSubmit(async (values) => {
    setFormError(undefined)
    try {
      const created = await create.mutateAsync(values)
      await qc.invalidateQueries({ queryKey: threadKeys.all })
      toast.success('Thread created')
      navigate(paths.thread(created.thread.id))
    } catch (e) {
      setFormError(applyApiErrors(form, e))
    }
  })

  return (
    <div className="mx-auto grid max-w-2xl gap-4">
      <Breadcrumbs items={[{ label: 'Threads', to: paths.threads }, { label: 'New thread' }]} />
      <PageHeader title="Start a thread" description="A group chat for a subject, a class or a project." />
      <Card>
        <CardBody>
          <form onSubmit={onSubmit} noValidate className="grid gap-5">
            <FormError message={formError} />
            <Field label="Title" required error={errors.title?.message}>
              <Input maxLength={TITLE_MAX} placeholder="e.g. Calculus II exam prep" {...form.register('title')} />
            </Field>
            <Field label="Description" hint="Optional. What is this group for?" error={errors.description?.message}>
              <Textarea rows={4} maxLength={DESCRIPTION_MAX} {...form.register('description')} />
            </Field>
            <Field label="Tags" hint={`Optional. Separate with commas, up to 5, ${TAG_MAX_LEN} characters each.`} error={errors.tags?.message}>
              <Input placeholder="algebra, exams" {...form.register('tags')} />
            </Field>
            <Field label="Maximum members" required hint={`${MEMBERS_MIN} to ${MEMBERS_MAX}, including you.`} error={errors.maxMembers?.message}>
              <Input inputMode="numeric" className="w-28" {...form.register('maxMembers')} />
            </Field>

            <Controller
              control={form.control}
              name="requiresApproval"
              render={({ field }) => (
                <div className="flex items-start justify-between gap-4">
                  <div className="grid gap-0.5">
                    <span id="approval-label" className="font-semibold">Approve new members</span>
                    <span id="approval-hint" className="text-sm text-muted">People ask to join and you decide. Turn off to let anyone join.</span>
                  </div>
                  <Switch checked={field.value} onCheckedChange={field.onChange} aria-labelledby="approval-label" aria-describedby="approval-hint" />
                </div>
              )}
            />

            <fieldset className="grid gap-2">
              <legend className="font-semibold">Add connections</legend>
              <p className="text-sm text-muted">Optional. They are added right away and notified.</p>
              {connections.isPending ? <p className="text-sm text-muted">Loading your connections…</p> : null}
              {connections.isError ? <p role="alert" className="text-sm text-danger">Couldn't load your connections. You can add people later from the thread.</p> : null}
              {connections.data?.length === 0 ? <p className="text-sm text-muted">You have no connections yet.</p> : null}
              <Controller
                control={form.control}
                name="memberIds"
                render={({ field }) => (
                  <ul className="grid max-h-60 gap-1 overflow-y-auto">
                    {connections.data?.map((c) => {
                      const checked = field.value.includes(c.id)
                      return (
                        <li key={c.id}>
                          <label className="flex items-center gap-3 rounded-md p-2 hover:bg-sunken">
                            <Checkbox checked={checked} onCheckedChange={(next) => field.onChange(next === true ? [...field.value, c.id] : field.value.filter((id) => id !== c.id))} />
                            <UserAvatar name={c.name} src={c.avatar} size="sm" />
                            <span className="min-w-0 truncate">{c.name} <span className="text-muted">@{c.username}</span></span>
                          </label>
                        </li>
                      )
                    })}
                  </ul>
                )}
              />
              {errors.memberIds?.message ? <p role="alert" className="text-sm text-danger">{errors.memberIds.message}</p> : null}
            </fieldset>

            <div className="flex justify-end gap-2">
              <Button type="button" variant="secondary" onClick={() => navigate(paths.threads)}>Cancel</Button>
              <Button type="submit" loading={isSubmitting}>Create thread</Button>
            </div>
          </form>
        </CardBody>
      </Card>
    </div>
  )
}
