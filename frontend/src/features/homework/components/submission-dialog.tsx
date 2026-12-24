import { useState } from 'react'
import { UserLink } from '@/features/profile/public'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { ConfirmDialog } from '@/components/ui/confirm-dialog'
import { Dialog, DialogContent } from '@/components/ui/dialog'
import { ErrorState } from '@/components/ui/error-state'
import { Field, Label } from '@/components/ui/field'
import { FormError } from '@/components/ui/form-error'
import { Textarea } from '@/components/ui/input'
import { Select } from '@/components/ui/select'
import { Skeleton } from '@/components/ui/skeleton'
import { toApiError } from '@/core/api'
import { formatDateTime } from '@/lib/format'
import { useCancelSubmission, useGiveFeedback, useSubmission, useSubmitSolution } from '../hooks/use-homework'
import { useSubmissionParam } from '../hooks/use-submission-param'
import { REACTIONS, type Reaction, type Submission } from '../types'
import { DifficultyBadge, HelpStatusBadge } from './badges'

const REACTION_LABELS: Record<Reaction, string> = { thanks: 'Thanks', lifesaver: 'Lifesaver', mindblown: 'Mind blown', perfect: 'Perfect' }
const NONE = 'none'

/** One help request: the problem, the solution, the feedback, and whichever action your role allows next. */
export function SubmissionDialog() {
  const { id, close } = useSubmissionParam()
  const q = useSubmission(id)
  return (
    <Dialog open={id !== undefined} onOpenChange={(o) => !o && close()}>
      <DialogContent title={q.data?.title ?? 'Help request'} description={q.data?.subject || undefined} className="max-w-xl">
        <div className="grid grid-cols-1 gap-4 overflow-y-auto px-5 pb-5">
          {q.isPending ? <Skeleton className="h-40" /> : q.isError ? <ErrorState compact error={q.error} onRetry={() => void q.refetch()} /> : <Body s={q.data} onGone={close} />}
        </div>
      </DialogContent>
    </Dialog>
  )
}

function Body({ s, onGone }: { s: Submission; onGone: () => void }) {
  const cancel = useCancelSubmission()
  const [confirming, setConfirming] = useState(false)
  const canCancel = s.i_am_requester || (s.i_am_helper && s.status === 'pending')

  return (
    <>
      <div className="flex flex-wrap items-center gap-2">
        <HelpStatusBadge status={s.status} />
        <DifficultyBadge difficulty={s.difficulty} />
        {s.assignment ? <span className="text-sm text-muted">Due {formatDateTime(s.assignment.due_date)}</span> : null}
      </div>
      <div className="flex flex-wrap gap-x-6 gap-y-2 text-sm">
        <span className="inline-flex items-center gap-2 text-muted">Asked by <UserLink user={s.requester} size="xs" /></span>
        <span className="inline-flex items-center gap-2 text-muted">Helped by <UserLink user={s.helper} size="xs" /></span>
      </div>
      {s.description ? <p className="whitespace-pre-line break-words text-sm">{s.description}</p> : null}

      {s.solution.text ? (
        <section aria-label="Solution" className="grid grid-cols-1 gap-1 rounded-md border border-line p-3">
          <h4 className="text-sm font-semibold">Solution{s.solution.submitted_at ? ` · ${formatDateTime(s.solution.submitted_at)}` : ''}</h4>
          <p className="whitespace-pre-line break-words text-sm">{s.solution.text}</p>
        </section>
      ) : null}
      {s.feedback.given_at ? (
        <section aria-label="Feedback" className="grid grid-cols-1 gap-1 rounded-md border border-line p-3">
          <h4 className="text-sm font-semibold">Feedback · {formatDateTime(s.feedback.given_at)}</h4>
          <p className="whitespace-pre-line break-words text-sm">{s.feedback.text || 'No written feedback.'}</p>
        </section>
      ) : null}

      {s.i_am_helper && (s.status === 'pending' || s.status === 'submitted') ? <SolutionForm s={s} /> : null}
      {s.i_am_requester && s.status === 'submitted' ? <FeedbackForm s={s} /> : null}
      {s.i_am_requester && s.status === 'pending' ? <p className="text-sm text-muted">Waiting for {s.helper?.name ?? 'your helper'} to send a solution.</p> : null}

      {canCancel ? (
        <div>
          <Button variant="ghost" onClick={() => setConfirming(true)}>{s.i_am_requester ? 'Cancel this help request' : 'Stop helping'}</Button>
        </div>
      ) : null}
      <ConfirmDialog
        open={confirming}
        onOpenChange={setConfirming}
        title={s.i_am_requester ? 'Cancel this help request?' : 'Stop helping with this?'}
        description="The other student will be told. This can’t be undone."
        confirmLabel={s.i_am_requester ? 'Cancel request' : 'Stop helping'}
        tone="danger"
        onConfirm={async () => { await cancel.mutateAsync(s.id); onGone() }}
      />
    </>
  )
}

function SolutionForm({ s }: { s: Submission }) {
  const submit = useSubmitSolution()
  const [text, setText] = useState(s.solution.text ?? '')
  const [error, setError] = useState<string>()
  const resubmit = s.status === 'submitted'

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault()
    if (!text.trim()) return setError('Write your solution first.')
    setError(undefined)
    try {
      await submit.mutateAsync({ id: s.id, text: text.trim() })
    } catch (err) {
      setError(toApiError(err).message)
    }
  }

  return (
    <form onSubmit={onSubmit} className="grid grid-cols-1 gap-3" noValidate>
      <Field label={resubmit ? 'Update your solution' : 'Your solution'} required>
        <Textarea rows={6} value={text} onChange={(e) => setText(e.target.value)} />
      </Field>
      <FormError message={error} />
      <div><Button type="submit" loading={submit.isPending}>{resubmit ? 'Send update' : 'Send solution'}</Button></div>
    </form>
  )
}

function FeedbackForm({ s }: { s: Submission }) {
  const give = useGiveFeedback()
  const [text, setText] = useState('')
  const [reaction, setReaction] = useState<string>(NONE)
  const [rating, setRating] = useState<string>(NONE)
  const [complete, setComplete] = useState(true)
  const [error, setError] = useState<string>()

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault()
    setError(undefined)
    try {
      await give.mutateAsync({
        id: s.id,
        body: {
          feedback_text: text.trim(),
          mark_complete: complete,
          ...(reaction !== NONE && { reaction_type: reaction as Reaction }),
          ...(rating !== NONE && { rating: Number(rating) }),
        },
      })
    } catch (err) {
      setError(toApiError(err).message)
    }
  }

  return (
    <form onSubmit={onSubmit} className="grid grid-cols-1 gap-3 border-t border-line pt-4" noValidate>
      <h4 className="text-sm font-semibold">How did it go?</h4>
      <Field label="Feedback for your helper">
        <Textarea rows={3} value={text} onChange={(e) => setText(e.target.value)} />
      </Field>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <Field label="Reaction">
          <Select value={reaction} onValueChange={setReaction} options={[{ value: NONE, label: 'No reaction' }, ...REACTIONS.map((r) => ({ value: r, label: REACTION_LABELS[r] }))]} />
        </Field>
        <Field label="Rating">
          <Select value={rating} onValueChange={setRating} options={[{ value: NONE, label: 'No rating' }, ...[5, 4, 3, 2, 1].map((n) => ({ value: String(n), label: `${n} of 5` }))]} />
        </Field>
      </div>
      <div className="flex items-center gap-2">
        <Checkbox id="mark-complete" checked={complete} onCheckedChange={(c) => setComplete(c === true)} />
        <Label htmlFor="mark-complete" className="font-normal">This solved it. Mark it complete.</Label>
      </div>
      <FormError message={error} />
      <div><Button type="submit" loading={give.isPending}>Send feedback</Button></div>
    </form>
  )
}
