import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Field, Label } from '@/components/ui/field'
import { FormError } from '@/components/ui/form-error'
import { Select } from '@/components/ui/select'
import { toApiError } from '@/core/api'
import { useUpdateAcademicInfo } from '../hooks/use-settings'
import { LEARNING_STYLES, LIMITS, STUDY_PREFERENCES, type AcademicInfo } from '../types'
import { SectionCard } from './section-card'
import { TagEditor } from './tag-editor'

const NONE = 'none'
const PREFERENCE_LABELS: Record<string, string> = {
  'group-study': 'Group study',
  'morning-study': 'Morning study',
  'explaining-concepts': 'Explaining concepts',
  'practical-projects': 'Practical projects',
}
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1)

export function AcademicSection({ info }: { info: AcademicInfo }) {
  const save = useUpdateAcademicInfo()
  const [draft, setDraft] = useState<AcademicInfo>({
    subjects: info.subjects,
    strong_subjects: info.strong_subjects,
    help_subjects: info.help_subjects,
    learning_style: info.learning_style,
    study_preferences: info.study_preferences,
  })
  const [error, setError] = useState<string>()
  const dirty = JSON.stringify(draft) !== JSON.stringify(info)

  const list = (key: 'subjects' | 'strong_subjects' | 'help_subjects') => ({
    items: draft[key],
    max: LIMITS.subjects,
    maxLength: LIMITS.subject,
    onAdd: (v: string) => setDraft((d) => ({ ...d, [key]: [...d[key], v] })),
    onRemove: (v: string) => setDraft((d) => ({ ...d, [key]: d[key].filter((x) => x !== v) })),
  })

  async function onSave() {
    setError(undefined)
    try {
      await save.mutateAsync(draft)
    } catch (e) {
      setError(toApiError(e).message)
    }
  }

  return (
    <SectionCard title="Academic info" description="Used to match you with students who can help, and who you can help.">
      <TagEditor label="Subjects I study" placeholder="e.g. Organic chemistry" {...list('subjects')} />
      <TagEditor label="Subjects I’m strong in" placeholder="e.g. Calculus" {...list('strong_subjects')} />
      <TagEditor label="Subjects I want help with" placeholder="e.g. Thermodynamics" {...list('help_subjects')} />
      <Field label="Learning style">
        <Select
          value={draft.learning_style ?? NONE}
          onValueChange={(v) => setDraft((d) => ({ ...d, learning_style: v === NONE ? null : v }))}
          options={[{ value: NONE, label: 'Not set' }, ...LEARNING_STYLES.map((s) => ({ value: s, label: cap(s) }))]}
        />
      </Field>
      <fieldset className="grid grid-cols-1 gap-2">
        <legend className="mb-1 text-sm font-semibold">Study preferences</legend>
        {STUDY_PREFERENCES.map((p) => {
          const checked = draft.study_preferences.includes(p)
          return (
            <div key={p} className="flex items-center gap-2">
              <Checkbox
                id={`pref-${p}`}
                checked={checked}
                onCheckedChange={(c) => setDraft((d) => ({ ...d, study_preferences: c === true ? [...d.study_preferences, p] : d.study_preferences.filter((x) => x !== p) }))}
              />
              <Label htmlFor={`pref-${p}`} className="font-normal">{PREFERENCE_LABELS[p]}</Label>
            </div>
          )
        })}
      </fieldset>
      <FormError message={error} />
      <div>
        <Button type="button" loading={save.isPending} disabled={!dirty} onClick={() => void onSave()}>Save changes</Button>
      </div>
    </SectionCard>
  )
}
