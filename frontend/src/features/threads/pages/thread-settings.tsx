import { zodResolver } from '@hookform/resolvers/zod'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Camera } from 'lucide-react'
import { useRef, useState } from 'react'
import { useForm } from 'react-hook-form'
import { Link, useNavigate, useParams } from 'react-router'
import { toast } from 'sonner'
import { paths } from '@/app/paths'
import { QueryBoundary } from '@/components/feedback/query-boundary'
import { UserAvatar } from '@/components/ui/avatar'
import { Breadcrumbs } from '@/components/ui/breadcrumbs'
import { Button } from '@/components/ui/button'
import { Card, CardBody, CardHeader, CardTitle } from '@/components/ui/card'
import { Switch } from '@/components/ui/checkbox'
import { ConfirmDialog } from '@/components/ui/confirm-dialog'
import { Dialog, DialogContent } from '@/components/ui/dialog'
import { EmptyState } from '@/components/ui/empty-state'
import { ErrorState } from '@/components/ui/error-state'
import { Field } from '@/components/ui/field'
import { FormError } from '@/components/ui/form-error'
import { Input, Textarea } from '@/components/ui/input'
import { PageHeader } from '@/components/ui/page-header'
import { Select } from '@/components/ui/select'
import { applyApiErrors } from '@/lib/forms'
import { useDocumentTitle } from '@/lib/use-document-title'
import {
  closeThread, deleteThread, getThreadDetail, getThreadMembers, getThreadSettings, membersKey, reopenThread, threadDetailKey, threadKeys,
  threadSettingsKey, transferOwnership, updateThread, updateThreadAccess, uploadThreadAvatar,
} from '../api'
import { DESCRIPTION_MAX, editThreadSchema, parseTags, TAG_MAX_LEN, TITLE_MAX, type EditThreadValues } from '../schemas'
import type { ThreadDetailResponse } from '../types'

const AVATAR_MAX_BYTES = 5 * 1024 * 1024

export function ThreadSettingsPage() {
  const { threadId } = useParams()
  const id = Number(threadId)
  const valid = Number.isInteger(id) && id > 0
  const query = useQuery({ queryKey: threadDetailKey(id), queryFn: ({ signal }) => getThreadDetail(id, signal), enabled: valid })
  useDocumentTitle('Thread settings')

  if (!valid) return <ErrorState title="Thread not found" description="This link doesn't point to a thread." />
  return (
    <QueryBoundary query={query}>
      {(detail) =>
        detail.user_status.is_creator ? (
          <Settings detail={detail} />
        ) : (
          <EmptyState title="Only the owner can change settings" description="Ask the owner of this thread to make changes." action={<Button asChild><Link to={paths.thread(id)}>Back to thread</Link></Button>} />
        )
      }
    </QueryBoundary>
  )
}

function Settings({ detail }: { detail: ThreadDetailResponse }) {
  const { thread } = detail
  return (
    <div className="mx-auto grid max-w-2xl gap-4">
      <Breadcrumbs items={[{ label: 'Threads', to: paths.threads }, { label: thread.title, to: paths.thread(thread.id) }, { label: 'Settings' }]} />
      <PageHeader title="Thread settings" />
      <DetailsCard detail={detail} />
      <AccessCard threadId={thread.id} />
      <OwnershipCard detail={detail} />
      <DangerCard detail={detail} />
    </div>
  )
}

function useRefreshThread(threadId: number) {
  const qc = useQueryClient()
  return () => {
    void qc.invalidateQueries({ queryKey: threadDetailKey(threadId) })
    void qc.invalidateQueries({ queryKey: threadSettingsKey(threadId) })
    void qc.invalidateQueries({ queryKey: threadKeys.sub('mine') })
  }
}

function DetailsCard({ detail }: { detail: ThreadDetailResponse }) {
  const { thread } = detail
  const refresh = useRefreshThread(thread.id)
  const [formError, setFormError] = useState<string>()
  const avatarInput = useRef<HTMLInputElement>(null)
  const form = useForm<EditThreadValues>({
    resolver: zodResolver(editThreadSchema),
    defaultValues: { title: thread.title, description: thread.description ?? '', tags: (thread.tags ?? []).join(', '), maxMembers: String(thread.max_members) },
  })
  const { errors, isDirty, isSubmitting } = form.formState
  const save = useMutation({
    mutationFn: (v: EditThreadValues) => updateThread(thread.id, { title: v.title, description: v.description, tags: parseTags(v.tags), max_members: Number(v.maxMembers) }),
    meta: { errorToast: false },
  })
  const avatar = useMutation({ mutationFn: (file: File) => uploadThreadAvatar(thread.id, file), meta: { successMessage: 'Picture updated' }, onSettled: refresh })

  const onSubmit = form.handleSubmit(async (values) => {
    setFormError(undefined)
    try {
      await save.mutateAsync(values)
      toast.success('Thread updated')
      form.reset(values)
      refresh()
    } catch (e) {
      setFormError(applyApiErrors(form, e))
    }
  })

  const pickAvatar = (file: File | undefined) => {
    if (!file) return
    if (!file.type.startsWith('image/')) return void toast.error('Choose an image file.')
    if (file.size > AVATAR_MAX_BYTES) return void toast.error('The picture must be under 5 MB.')
    avatar.mutate(file)
  }

  return (
    <Card>
      <CardHeader><CardTitle>Details</CardTitle></CardHeader>
      <CardBody>
        <div className="mb-4 flex items-center gap-3">
          <UserAvatar name={thread.title} src={thread.avatar} size="lg" />
          <input ref={avatarInput} type="file" accept="image/*" hidden aria-label="Choose a thread picture" onChange={(e) => { pickAvatar(e.target.files?.[0]); e.target.value = '' }} />
          <Button variant="secondary" loading={avatar.isPending} onClick={() => avatarInput.current?.click()}><Camera aria-hidden="true" />Change picture</Button>
        </div>
        <form onSubmit={onSubmit} noValidate className="grid gap-4">
          <FormError message={formError} />
          <Field label="Title" required error={errors.title?.message}><Input maxLength={TITLE_MAX} {...form.register('title')} /></Field>
          <Field label="Description" error={errors.description?.message}><Textarea rows={4} maxLength={DESCRIPTION_MAX} {...form.register('description')} /></Field>
          <Field label="Tags" hint={`Separate with commas, up to 5, ${TAG_MAX_LEN} characters each.`} error={errors.tags?.message}><Input {...form.register('tags')} /></Field>
          <Field label="Maximum members" required hint={`Currently ${thread.member_count} in the thread.`} error={errors.maxMembers?.message}><Input inputMode="numeric" className="w-28" {...form.register('maxMembers')} /></Field>
          <div className="flex justify-end"><Button type="submit" disabled={!isDirty} loading={isSubmitting}>Save changes</Button></div>
        </form>
      </CardBody>
    </Card>
  )
}

function AccessCard({ threadId }: { threadId: number }) {
  const qc = useQueryClient()
  const refresh = useRefreshThread(threadId)
  const query = useQuery({ queryKey: threadSettingsKey(threadId), queryFn: ({ signal }) => getThreadSettings(threadId, signal) })
  const approval = useMutation({
    mutationFn: (value: boolean) => updateThreadAccess(threadId, { requires_approval: value }),
    // Flip at once; settle on the server's answer.
    onMutate: async (value) => {
      await qc.cancelQueries({ queryKey: threadSettingsKey(threadId) })
      const previous = qc.getQueryData(threadSettingsKey(threadId))
      qc.setQueryData(threadSettingsKey(threadId), (old: { requires_approval: boolean } | undefined) => (old ? { ...old, requires_approval: value } : old))
      return { previous }
    },
    onError: (_e, _v, ctx) => qc.setQueryData(threadSettingsKey(threadId), ctx?.previous),
    onSettled: refresh,
  })
  const open = useMutation({
    mutationFn: (value: boolean) => (value ? reopenThread(threadId) : closeThread(threadId)),
    onMutate: async (value) => {
      await qc.cancelQueries({ queryKey: threadSettingsKey(threadId) })
      const previous = qc.getQueryData(threadSettingsKey(threadId))
      qc.setQueryData(threadSettingsKey(threadId), (old: { is_open: boolean } | undefined) => (old ? { ...old, is_open: value } : old))
      return { previous }
    },
    onError: (_e, _v, ctx) => qc.setQueryData(threadSettingsKey(threadId), ctx?.previous),
    onSettled: refresh,
  })

  return (
    <Card>
      <CardHeader><CardTitle>Who can join</CardTitle></CardHeader>
      <CardBody>
        <QueryBoundary query={query}>
          {(s) => (
            <ul className="grid gap-4">
              <li className="flex items-start justify-between gap-4">
                <div className="grid gap-0.5">
                  <span id="open-label" className="font-semibold">Open to new members</span>
                  <span id="open-hint" className="text-sm text-muted">When off, nobody can join or send requests.</span>
                </div>
                <Switch checked={s.is_open} aria-labelledby="open-label" aria-describedby="open-hint" onCheckedChange={(v) => open.mutate(v)} />
              </li>
              <li className="flex items-start justify-between gap-4">
                <div className="grid gap-0.5">
                  <span id="approval-label" className="font-semibold">Approve new members</span>
                  <span id="approval-hint" className="text-sm text-muted">People ask to join and you or a moderator decide.</span>
                </div>
                <Switch checked={s.requires_approval} aria-labelledby="approval-label" aria-describedby="approval-hint" onCheckedChange={(v) => approval.mutate(v)} />
              </li>
            </ul>
          )}
        </QueryBoundary>
      </CardBody>
    </Card>
  )
}

function OwnershipCard({ detail }: { detail: ThreadDetailResponse }) {
  const { thread } = detail
  const navigate = useNavigate()
  const qc = useQueryClient()
  const [target, setTarget] = useState('')
  const [confirm, setConfirm] = useState(false)
  const members = useQuery({ queryKey: membersKey(thread.id), queryFn: ({ signal }) => getThreadMembers(thread.id, signal) })
  const options = (members.data ?? []).filter((m) => m.role !== 'creator').map((m) => ({ value: String(m.id), label: `${m.name} (@${m.username})` }))
  const chosen = options.find((o) => o.value === target)
  const transfer = useMutation({ mutationFn: () => transferOwnership(thread.id, Number(target)), meta: { successMessage: 'Ownership transferred' } })

  return (
    <Card>
      <CardHeader><CardTitle>Transfer ownership</CardTitle></CardHeader>
      <CardBody className="grid gap-3">
        <p className="text-sm text-muted">The new owner controls settings and members. You become a moderator.</p>
        <Field label="New owner">
          <Select aria-label="New owner" options={options} value={target} onValueChange={setTarget} placeholder={options.length ? 'Choose a member' : 'No other members yet'} disabled={options.length === 0} />
        </Field>
        <div><Button variant="secondary" disabled={!target} onClick={() => setConfirm(true)}>Transfer ownership</Button></div>
      </CardBody>
      <ConfirmDialog
        open={confirm}
        onOpenChange={setConfirm}
        title={`Make ${chosen?.label ?? 'this member'} the owner?`}
        description="You will no longer be able to change these settings."
        confirmLabel="Transfer"
        tone="danger"
        onConfirm={async () => {
          await transfer.mutateAsync()
          await qc.invalidateQueries({ queryKey: threadKeys.all })
          navigate(paths.thread(thread.id))
        }}
      />
    </Card>
  )
}

function DangerCard({ detail }: { detail: ThreadDetailResponse }) {
  const { thread } = detail
  const navigate = useNavigate()
  const qc = useQueryClient()
  const [confirm, setConfirm] = useState(false)
  const [typed, setTyped] = useState('')
  const remove = useMutation({ mutationFn: () => deleteThread(thread.id), meta: { successMessage: 'Thread deleted' } })
  const onDelete = async () => {
    await remove.mutateAsync()
    await qc.invalidateQueries({ queryKey: threadKeys.all })
    navigate(paths.threads, { replace: true })
  }

  return (
    <Card className="border-danger">
      <CardHeader><CardTitle>Delete thread</CardTitle></CardHeader>
      <CardBody className="grid gap-3">
        <p className="text-sm text-muted">Deletes the thread and all of its messages for everyone. This can't be undone.</p>
        <div><Button variant="danger" onClick={() => setConfirm(true)}>Delete thread</Button></div>
      </CardBody>
      <Dialog open={confirm} onOpenChange={(o) => { setConfirm(o); if (!o) setTyped('') }}>
        <DialogContent
          title={`Delete "${thread.title}"?`}
          description="Every member loses access and every message is deleted."
          footer={
            <>
              <Button variant="secondary" onClick={() => setConfirm(false)}>Cancel</Button>
              <Button variant="danger" disabled={typed.trim() !== thread.title} loading={remove.isPending} onClick={() => void onDelete()}>Delete forever</Button>
            </>
          }
        >
          <Field label={`Type "${thread.title}" to confirm`}>
            <Input value={typed} onChange={(e) => setTyped(e.target.value)} autoComplete="off" />
          </Field>
        </DialogContent>
      </Dialog>
    </Card>
  )
}
