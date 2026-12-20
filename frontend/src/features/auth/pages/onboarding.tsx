import { useMutation, useQuery } from '@tanstack/react-query'
import { UserPlus } from 'lucide-react'
import { useState, type FormEvent } from 'react'
import { useNavigate } from 'react-router'
import { paths } from '@/app/paths'
import { QueryBoundary } from '@/components/feedback/query-boundary'
import { UserAvatar } from '@/components/ui/avatar'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardBody } from '@/components/ui/card'
import { Checkbox } from '@/components/ui/checkbox'
import { EmptyState } from '@/components/ui/empty-state'
import { Field, Label } from '@/components/ui/field'
import { FormError } from '@/components/ui/form-error'
import { Input } from '@/components/ui/input'
import { PageHeader } from '@/components/ui/page-header'
import { Select } from '@/components/ui/select'
import { toast } from '@/components/ui/toaster'
import { errorMessage } from '@/core/api/errors'
import { useAuth } from '@/core/auth/use-auth'
import { StudySchedule, type Schedule } from '../components/study-schedule'
import { onboardingApi, type OnboardingAnswers, type SuggestedPerson } from '../api'
import { authKeys } from '../keys'

const NONE = 'none'
const CLASS_LEVELS = ['100 Level', '200 Level', '300 Level', '400 Level', '500 Level']
const LEARNING_STYLES = [
  { value: 'visual', label: 'Visual: diagrams and videos' },
  { value: 'auditory', label: 'Auditory: listening and discussing' },
  { value: 'kinesthetic', label: 'Hands-on: practising' },
  { value: 'reading', label: 'Reading and writing' },
]
const SESSION_LENGTHS = [
  { value: '30-minutes', label: '30 minutes' },
  { value: '1-hour', label: '1 hour' },
  { value: '1.5-hours', label: '1.5 hours' },
  { value: '2-hours', label: '2 hours' },
]
const STUDY_PREFERENCES = [
  { value: 'group-study', label: 'Studying in groups' },
  { value: 'morning-study', label: 'Studying in the morning' },
  { value: 'explaining-concepts', label: 'Explaining concepts to others' },
  { value: 'practical-projects', label: 'Practical projects' },
]

/** "algebra, physics" → ["algebra", "physics"]. */
const toList = (text: string) => text.split(',').map((s) => s.trim()).filter(Boolean)

export function OnboardingPage() {
  const navigate = useNavigate()
  const [step, setStep] = useState<'about' | 'people'>('about')
  const goHome = () => navigate(paths.home, { replace: true })

  return (
    <div className="mx-auto max-w-2xl">
      {step === 'about' ? <AboutStep onDone={() => setStep('people')} /> : <PeopleStep onDone={goHome} />}
    </div>
  )
}

function AboutStep({ onDone }: { onDone: () => void }) {
  const { user } = useAuth()
  const [department, setDepartment] = useState('')
  const [classLevel, setClassLevel] = useState(NONE)
  const [subjects, setSubjects] = useState('')
  const [helpSubjects, setHelpSubjects] = useState('')
  const [strongSubjects, setStrongSubjects] = useState('')
  const [style, setStyle] = useState(NONE)
  const [length, setLength] = useState(NONE)
  const [prefs, setPrefs] = useState<string[]>([])
  const [schedule, setSchedule] = useState<Schedule>({})
  const [error, setError] = useState<string>()

  const save = useMutation({
    mutationFn: (answers: OnboardingAnswers) => onboardingApi.saveAnswers(user?.email ?? '', answers),
    meta: { errorToast: false },
  })

  const onSubmit = async (e: FormEvent) => {
    e.preventDefault()
    setError(undefined)
    try {
      await save.mutateAsync({
        department: department.trim(),
        class_level: classLevel === NONE ? '' : classLevel,
        subjects: toList(subjects),
        help_subjects: toList(helpSubjects),
        strong_subjects: toList(strongSubjects),
        learning_style: style === NONE ? '' : style,
        study_preferences: prefs,
        session_length: length === NONE ? '' : length,
        study_schedule: schedule,
      })
      onDone()
    } catch (err) {
      setError(errorMessage(err))
    }
  }

  const togglePref = (value: string, on: boolean) => setPrefs((p) => (on ? [...p, value] : p.filter((v) => v !== value)))

  return (
    <>
      <PageHeader title={`Welcome${user ? `, ${user.name.split(' ')[0]}` : ''}`} description="Tell us a little about how you study and we’ll suggest classmates to connect with. Everything here is optional." />
      <form onSubmit={onSubmit} className="grid gap-5" noValidate>
        <FormError message={error} />
        <div className="grid gap-5 sm:grid-cols-2">
          <Field label="Department">
            <Input value={department} onChange={(e) => setDepartment(e.target.value)} maxLength={100} autoComplete="off" />
          </Field>
          <Field label="Level">
            <Select
              value={classLevel}
              onValueChange={setClassLevel}
              options={[{ value: NONE, label: 'Prefer not to say' }, ...CLASS_LEVELS.map((l) => ({ value: l, label: l }))]}
            />
          </Field>
        </div>
        <Field label="Subjects you’re studying" hint="Separate with commas, e.g. calculus, organic chemistry">
          <Input value={subjects} onChange={(e) => setSubjects(e.target.value)} autoComplete="off" />
        </Field>
        <div className="grid gap-5 sm:grid-cols-2">
          <Field label="Subjects you need help with">
            <Input value={helpSubjects} onChange={(e) => setHelpSubjects(e.target.value)} autoComplete="off" />
          </Field>
          <Field label="Subjects you can help with">
            <Input value={strongSubjects} onChange={(e) => setStrongSubjects(e.target.value)} autoComplete="off" />
          </Field>
        </div>
        <div className="grid gap-5 sm:grid-cols-2">
          <Field label="How you learn best">
            <Select value={style} onValueChange={setStyle} options={[{ value: NONE, label: 'Not sure' }, ...LEARNING_STYLES]} />
          </Field>
          <Field label="Study session length">
            <Select value={length} onValueChange={setLength} options={[{ value: NONE, label: 'No preference' }, ...SESSION_LENGTHS]} />
          </Field>
        </div>
        <fieldset className="grid gap-2">
          <legend className="mb-1 text-sm font-semibold">You like</legend>
          {STUDY_PREFERENCES.map((p) => (
            <div key={p.value} className="flex items-center gap-2">
              <Checkbox id={`pref-${p.value}`} checked={prefs.includes(p.value)} onCheckedChange={(c) => togglePref(p.value, c === true)} />
              <Label htmlFor={`pref-${p.value}`} className="font-normal">
                {p.label}
              </Label>
            </div>
          ))}
        </fieldset>
        <StudySchedule value={schedule} onChange={setSchedule} />
        <div className="flex flex-wrap justify-end gap-2">
          <Button type="button" variant="ghost" onClick={onDone}>
            Skip for now
          </Button>
          <Button type="submit" loading={save.isPending}>
            Save and continue
          </Button>
        </div>
      </form>
    </>
  )
}

function PeopleStep({ onDone }: { onDone: () => void }) {
  const query = useQuery({ queryKey: authKeys.sub('onboarding-suggestions'), queryFn: ({ signal }) => onboardingApi.suggestions(signal) })
  const [requested, setRequested] = useState<number[]>([])
  const [failed, setFailed] = useState<string>()

  const markRequested = (ids: number[]) => setRequested((r) => [...new Set([...r, ...ids])])
  const connectOne = useMutation({
    mutationFn: (id: number) => onboardingApi.connect(id),
    meta: { errorToast: false },
    onSuccess: (_r, id) => markRequested([id]),
    onError: (e) => setFailed(errorMessage(e)),
  })
  const connectAll = useMutation({
    mutationFn: (ids: number[]) => onboardingApi.connectAll(ids),
    meta: { errorToast: false },
    onSuccess: (result, ids) => {
      markRequested(ids)
      toast.success(`${result.requested_count} request${result.requested_count === 1 ? '' : 's'} sent`)
    },
    onError: (e) => setFailed(errorMessage(e)),
  })

  return (
    <>
      <PageHeader title="People you may want to know" description="Send a request to connect. You can always find more people later." />
      <FormError message={failed} className="mb-4" />
      <QueryBoundary
        query={query}
        isEmpty={(d) => (d.matches ?? []).length === 0}
        empty={
          <EmptyState
            icon={UserPlus}
            title="No suggestions yet"
            description="Once more classmates join, they’ll show up here."
            action={<Button onClick={onDone}>Go to your feed</Button>}
          />
        }
      >
        {(data) => {
          const matches = data.matches ?? []
          const pending = matches.filter((m) => !requested.includes(m.user.id)).map((m) => m.user.id)
          return (
            <>
              <ul className="grid gap-3" aria-label="Suggested people">
                {matches.map((m) => (
                  <li key={m.user.id}>
                    <PersonCard match={m} requested={requested.includes(m.user.id)} busy={connectOne.isPending && connectOne.variables === m.user.id} onConnect={() => connectOne.mutate(m.user.id)} />
                  </li>
                ))}
              </ul>
              <div className="mt-5 flex flex-wrap justify-end gap-2">
                {pending.length > 1 ? (
                  <Button variant="secondary" loading={connectAll.isPending} onClick={() => connectAll.mutate(pending.slice(0, 25))}>
                    Connect with everyone
                  </Button>
                ) : null}
                <Button onClick={onDone}>{requested.length > 0 ? 'Continue' : 'Skip for now'}</Button>
              </div>
            </>
          )
        }}
      </QueryBoundary>
    </>
  )
}

function PersonCard({ match, requested, busy, onConnect }: { match: SuggestedPerson; requested: boolean; busy: boolean; onConnect: () => void }) {
  const { user, reasons, match_score } = match
  return (
    <Card>
      <CardBody className="flex items-start gap-3">
        <UserAvatar name={user.name} src={user.avatar} />
        <div className="grid min-w-0 flex-1 gap-1">
          <p className="truncate font-semibold">{user.name}</p>
          <p className="truncate text-sm text-muted">{[user.department, user.class_level].filter(Boolean).join(' · ') || (user.username ? `@${user.username}` : '')}</p>
          <div className="flex flex-wrap gap-1.5">
            {match_score !== null ? <Badge tone="primary">{match_score}% match</Badge> : null}
            {reasons.map((r) => (
              <Badge key={r}>{r}</Badge>
            ))}
          </div>
        </div>
        <Button variant={requested ? 'secondary' : 'primary'} size="sm" disabled={requested} loading={busy} onClick={onConnect} aria-label={requested ? `Request sent to ${user.name}` : `Connect with ${user.name}`}>
          {requested ? 'Requested' : 'Connect'}
        </Button>
      </CardBody>
    </Card>
  )
}
