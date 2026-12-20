import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Sparkles } from 'lucide-react'
import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent } from '@/components/ui/dialog'
import { Field } from '@/components/ui/field'
import { FormError } from '@/components/ui/form-error'
import { Input, Textarea } from '@/components/ui/input'
import { toast } from '@/components/ui/toaster'
import { errorMessage } from '@/core/api/errors'
import { postAiApi, type RefinedPost } from '../api'
import { useRefineDraft, useRefinePost, type useRefineStream } from '../hooks/use-refine-post'
import { postKeys } from '../keys'
import { RichText } from './rich-text'

interface DialogProps {
  postId: number
  open: boolean
  onOpenChange: (open: boolean) => void
}

/** Any reader can ask Learnora a question about a post. The answer is not saved anywhere. */
export function AskLearnoraDialog({ postId, open, onOpenChange }: DialogProps) {
  const [question, setQuestion] = useState('')
  const ask = useMutation({ mutationFn: () => postAiApi.ask(postId, question.trim()), meta: { errorToast: false } })

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        title="Ask Learnora"
        description="Learnora reads this post and answers your question. Leave it empty for a summary."
        footer={
          <>
            <Button variant="ghost" onClick={() => onOpenChange(false)}>
              Close
            </Button>
            <Button loading={ask.isPending} onClick={() => ask.mutate()}>
              <Sparkles aria-hidden="true" /> {ask.data ? 'Ask again' : 'Ask'}
            </Button>
          </>
        }
      >
        <div className="grid gap-4">
          <Field label="Your question (optional)">
            <Textarea rows={3} maxLength={1000} value={question} onChange={(e) => setQuestion(e.target.value)} placeholder="e.g. Can you explain the second step?" />
          </Field>
          {ask.isError ? <FormError message={errorMessage(ask.error)} /> : null}
          {ask.data ? (
            <section aria-label="Learnora’s answer" className="rounded-md border border-line bg-sunken p-3">
              <RichText text={ask.data.answer} className="text-sm" />
            </section>
          ) : null}
        </div>
      </DialogContent>
    </Dialog>
  )
}

interface RefineViewProps {
  stream: ReturnType<typeof useRefineStream>
  original: RefinedPost
  open: boolean
  onOpenChange: (open: boolean) => void
  applyLabel: string
  applying?: boolean
  applyError?: unknown
  onApply: (refined: RefinedPost) => void
}

/** The shared dialog: ask, watch it stream, compare with the original, then apply or discard. */
function RefineView({ stream: refine, original, open, onOpenChange, applyLabel, applying, applyError, onApply }: RefineViewProps) {
  const [instructions, setInstructions] = useState('')
  const { state } = refine

  function close(next: boolean) {
    // Closing the dialog while it is still writing cancels the request.
    if (!next) refine.stop()
    onOpenChange(next)
  }

  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent
        title="Refine with Learnora"
        description="Learnora tidies the wording and structure without changing what you’re saying. You review it before anything is saved."
        footer={
          state.status === 'ready' ? (
            <>
              <Button variant="ghost" onClick={refine.reset}>
                Discard
              </Button>
              <Button loading={applying} onClick={() => onApply(state.refined)}>
                {applyLabel}
              </Button>
            </>
          ) : state.status === 'streaming' ? (
            <Button variant="secondary" onClick={refine.stop}>
              Stop
            </Button>
          ) : (
            <>
              <Button variant="ghost" onClick={() => close(false)}>
                Close
              </Button>
              <Button onClick={() => void refine.start(instructions.trim())}>
                <Sparkles aria-hidden="true" /> {state.status === 'failed' ? 'Try again' : 'Refine'}
              </Button>
            </>
          )
        }
      >
        <div className="grid gap-4">
          {state.status === 'ready' ? null : (
            <Field label="What should change? (optional)">
              <Input value={instructions} maxLength={300} onChange={(e) => setInstructions(e.target.value)} placeholder="e.g. make it more concise" disabled={state.status === 'streaming'} />
            </Field>
          )}
          {state.status === 'streaming' ? (
            <p role="status" className="text-sm text-muted">
              Learnora is rewriting your post…{state.received > 0 ? ` ${state.received.toLocaleString()} characters so far.` : ''}
            </p>
          ) : null}
          {state.status === 'failed' ? <FormError message={state.message} /> : null}
          {applyError ? <FormError message={errorMessage(applyError)} /> : null}
          {state.status === 'ready' ? (
            <div className="grid gap-4 sm:grid-cols-2">
              <Version heading="Your version" value={original} />
              <Version heading="Learnora’s version" value={state.refined} highlight />
            </div>
          ) : null}
        </div>
      </DialogContent>
    </Dialog>
  )
}

/** Author only: refine a saved post, then apply it to the post. */
export function RefinePostDialog({ postId, original, open, onOpenChange }: DialogProps & { original: RefinedPost }) {
  const qc = useQueryClient()
  const stream = useRefinePost(postId)
  const apply = useMutation({
    mutationFn: (refined: RefinedPost) => postAiApi.applyRefinement(postId, refined),
    meta: { errorToast: false },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: postKeys.detail(postId) })
      void qc.invalidateQueries({ queryKey: postKeys.lists() })
      toast.success('Post updated')
      stream.reset()
      onOpenChange(false)
    },
  })
  return <RefineView stream={stream} original={original} open={open} onOpenChange={onOpenChange} applyLabel="Apply to my post" applying={apply.isPending} applyError={apply.isError ? apply.error : undefined} onApply={(r) => apply.mutate(r)} />
}

/** Composer: refine what is typed so far. "Use this version" fills the form; nothing is posted or saved. */
export function RefineDraftDialog({
  draft,
  open,
  onOpenChange,
  onUse,
}: {
  draft: () => RefinedPost
  open: boolean
  onOpenChange: (open: boolean) => void
  onUse: (refined: RefinedPost) => void
}) {
  const stream = useRefineDraft(draft)
  // The comparison shows what was typed when the dialog opened.
  const [original, setOriginal] = useState<RefinedPost>({ title: '', content: '' })
  const [seen, setSeen] = useState(false)
  if (open && !seen) {
    setSeen(true)
    setOriginal(draft())
  } else if (!open && seen) setSeen(false)
  return (
    <RefineView
      stream={stream}
      original={original}
      open={open}
      onOpenChange={onOpenChange}
      applyLabel="Use this version"
      onApply={(refined) => {
        onUse(refined)
        stream.reset()
        onOpenChange(false)
      }}
    />
  )
}

function Version({ heading, value, highlight }: { heading: string; value: RefinedPost; highlight?: boolean }) {
  return (
    <section aria-label={heading} className={highlight ? 'grid gap-2 rounded-md border border-primary/40 bg-primary-soft p-3' : 'grid gap-2 rounded-md border border-line p-3'}>
      <h3 className="text-xs font-bold tracking-wide text-muted uppercase">{heading}</h3>
      <p className="font-bold break-words">{value.title}</p>
      <RichText text={value.content} className="max-h-72 overflow-y-auto text-sm" />
    </section>
  )
}
