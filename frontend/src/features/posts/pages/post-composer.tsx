import { zodResolver } from '@hookform/resolvers/zod'
import { Sparkles } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Controller, useForm, useWatch } from 'react-hook-form'
import { Link, useNavigate, useParams } from 'react-router'
import { paths } from '@/app/paths'
import { QueryBoundary } from '@/components/feedback/query-boundary'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { ErrorState } from '@/components/ui/error-state'
import { Field, Label } from '@/components/ui/field'
import { FormError, InfoBanner } from '@/components/ui/form-error'
import { Input, Textarea } from '@/components/ui/input'
import { PageHeader } from '@/components/ui/page-header'
import { Select } from '@/components/ui/select'
import { toast } from '@/components/ui/toaster'
import { applyApiErrors } from '@/lib/forms'
import { useDebouncedValue } from '@/lib/use-debounced-value'
import { RefineDraftDialog } from '../components/post-ai-dialogs'
import { ResourceUploader } from '../components/resource-uploader'
import { TagInput } from '../components/tag-input'
import { clearDraft, loadDraft, saveDraft } from '../draft'
import { usePost } from '../hooks/use-post'
import { useCreatePost, useEditPost } from '../hooks/use-post-editor'
import { POST_TYPES, postFormSchema, TEXT_MAX, type PostFormValues } from '../schemas'
import type { PostDetail, PostResource } from '../types'

export function NewPostPage() {
  return <Composer mode="create" />
}

export function EditPostPage() {
  const { postId } = useParams()
  const query = usePost(postId)
  return (
    <QueryBoundary query={query}>
      {(detail) =>
        detail.permissions.can_edit ? (
          <Composer mode="edit" detail={detail} />
        ) : (
          <ErrorState title="You can’t edit this post" description="Only its author can change it." onRetry={undefined} />
        )
      }
    </QueryBoundary>
  )
}

type ComposerProps = { mode: 'create'; detail?: undefined } | { mode: 'edit'; detail: PostDetail }

function Composer({ mode, detail }: ComposerProps) {
  const navigate = useNavigate()
  const editing = mode === 'edit'
  const [draft] = useState(() => (editing ? null : loadDraft()))
  const [tags, setTags] = useState<string[]>(editing ? (detail.post.tags ?? []) : (draft?.tags ?? []))
  const [resources, setResources] = useState<PostResource[]>(editing ? (detail.post.resources ?? []) : [])
  const [formError, setFormError] = useState<string>()
  const [restored, setRestored] = useState(Boolean(draft && (draft.title || draft.text_content)))

  const create = useCreatePost()
  const edit = useEditPost(editing ? detail.post.id : 0)

  const form = useForm<PostFormValues>({
    resolver: zodResolver(postFormSchema),
    defaultValues: editing
      ? { title: detail.post.title, text_content: detail.post.text_content, post_type: detail.post.post_type as PostFormValues['post_type'], department: detail.post.department ?? '', thread_enabled: detail.post.thread_enabled, thread_title: '' }
      : { title: draft?.title ?? '', text_content: draft?.text_content ?? '', post_type: (draft?.post_type as PostFormValues['post_type']) ?? 'question', department: draft?.department ?? '', thread_enabled: false, thread_title: '' },
  })
  const { errors } = form.formState

  // Save the unsent draft shortly after typing stops.
  const watched = useWatch({ control: form.control })
  const snapshot = useDebouncedValue(JSON.stringify({ v: watched, tags }), 600)
  useEffect(() => {
    if (editing) return
    const { v } = JSON.parse(snapshot) as { v: Partial<PostFormValues> }
    saveDraft({ title: v.title ?? '', text_content: v.text_content ?? '', post_type: v.post_type ?? 'question', department: v.department ?? '', tags })
    // `tags` is inside `snapshot`; it is read here only to avoid parsing it back out.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [snapshot, editing])

  const threadWasEnabled = editing && detail.post.thread_enabled
  const threadOn = useWatch({ control: form.control, name: 'thread_enabled' })
  const textLength = (useWatch({ control: form.control, name: 'text_content' }) ?? '').length
  const postType = useWatch({ control: form.control, name: 'post_type' })
  const pending = create.isPending || edit.isPending
  const [refining, setRefining] = useState(false)
  const titleText = useWatch({ control: form.control, name: 'title' }) ?? ''
  const canRefine = titleText.trim().length > 0 && textLength > 0

  const onSubmit = form.handleSubmit(async (values) => {
    setFormError(undefined)
    try {
      if (editing) {
        const enablingThread = values.thread_enabled && !threadWasEnabled
        await edit.mutateAsync({
          title: values.title.trim(),
          text_content: values.text_content.trim(),
          tags,
          resources,
          ...(enablingThread ? { thread_enabled: true, thread_title: values.thread_title || undefined } : {}),
        })
        toast.success('Post updated')
        navigate(paths.post(detail.post.id))
      } else {
        const result = await create.mutateAsync({
          title: values.title.trim(),
          text_content: values.text_content.trim(),
          post_type: values.post_type,
          ...(values.department ? { department: values.department } : {}),
          tags,
          resources,
          thread_enabled: values.thread_enabled,
          ...(values.thread_enabled && values.thread_title ? { thread_title: values.thread_title } : {}),
        })
        clearDraft()
        navigate(paths.post(result.post.id))
      }
    } catch (e) {
      setFormError(applyApiErrors(form, e))
    }
  })

  const typeHint = POST_TYPES.find((t) => t.value === postType)?.hint

  return (
    <div className="mx-auto max-w-3xl">
      <PageHeader title={editing ? 'Edit post' : 'New post'} breadcrumbs={editing ? [{ label: detail.post.title, to: paths.post(detail.post.id) }, { label: 'Edit' }] : undefined} />
      <form onSubmit={onSubmit} noValidate className="grid gap-5">
        <FormError message={formError} />
        {restored ? (
          <InfoBanner className="flex flex-wrap items-center justify-between gap-2">
            <span>We restored a draft you hadn’t posted.</span>
            <Button
              type="button"
              variant="link"
              onClick={() => {
                clearDraft()
                form.reset({ title: '', text_content: '', post_type: 'question', department: '', thread_enabled: false, thread_title: '' })
                setTags([])
                setRestored(false)
              }}
            >
              Discard draft
            </Button>
          </InfoBanner>
        ) : null}

        <Field label="Type" hint={editing ? 'The type can’t be changed after posting.' : typeHint}>
          <Controller control={form.control} name="post_type" render={({ field }) => <Select value={field.value} onValueChange={field.onChange} disabled={editing} options={POST_TYPES.map((t) => ({ value: t.value, label: t.label }))} />} />
        </Field>
        <Field label="Title" required error={errors.title?.message}>
          <Input maxLength={200} autoComplete="off" {...form.register('title')} />
        </Field>
        <Field label="Details" error={errors.text_content?.message} hint={`${textLength.toLocaleString()} / ${TEXT_MAX.toLocaleString()}. Links and @username mentions work.`}>
          <Textarea rows={10} {...form.register('text_content')} />
        </Field>
        <div className="-mt-2 flex flex-wrap items-center gap-2">
          <Button type="button" variant="secondary" size="sm" disabled={!canRefine} onClick={() => setRefining(true)}>
            <Sparkles aria-hidden="true" /> Refine with AI
          </Button>
          <span className="text-xs text-muted">Tidies the wording. You compare it before anything changes.</span>
        </div>
        <RefineDraftDialog
          open={refining}
          onOpenChange={setRefining}
          draft={() => ({ title: form.getValues('title').trim(), content: form.getValues('text_content').trim() })}
          onUse={(r) => {
            form.setValue('title', r.title.slice(0, 200), { shouldDirty: true, shouldValidate: true })
            form.setValue('text_content', r.content.slice(0, TEXT_MAX), { shouldDirty: true, shouldValidate: true })
          }}
        />
        <Field label="Tags" hint="Up to 5. Helps people find your post.">
          <TagInput value={tags} onChange={setTags} />
        </Field>
        {!editing ? (
          <Field label="Department (optional)" error={errors.department?.message} hint="Defaults to the one on your profile.">
            <Input autoComplete="off" {...form.register('department')} />
          </Field>
        ) : null}

        <div className="grid gap-1.5">
          <Label>Files</Label>
          <ResourceUploader value={resources} onChange={setResources} />
        </div>

        {!threadWasEnabled ? (
          <div className="grid gap-3 rounded-md border border-line p-4">
            <div className="flex items-start gap-3">
              <Controller control={form.control} name="thread_enabled" render={({ field }) => <Checkbox id="thread-enabled" checked={field.value} onCheckedChange={(c) => field.onChange(c === true)} />} />
              <div className="grid gap-0.5">
                <Label htmlFor="thread-enabled">Open a discussion thread</Label>
                <p className="text-sm text-muted">A group space for people who want to work through this together.</p>
              </div>
            </div>
            {threadOn ? (
              <Field label="Thread name (optional)" hint="Defaults to the post title.">
                <Input autoComplete="off" {...form.register('thread_title')} />
              </Field>
            ) : null}
          </div>
        ) : null}

        <div className="flex flex-wrap justify-end gap-2">
          <Button asChild variant="ghost">
            <Link to={editing ? paths.post(detail.post.id) : paths.home}>Cancel</Link>
          </Button>
          <Button type="submit" size="lg" loading={pending}>
            {editing ? 'Save changes' : 'Post'}
          </Button>
        </div>
      </form>
    </div>
  )
}
