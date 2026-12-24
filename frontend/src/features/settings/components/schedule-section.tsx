import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { FormError } from '@/components/ui/form-error'
import { toApiError } from '@/core/api'
import { useSaveSchedule } from '../hooks/use-settings'
import { STUDY_DAYS, STUDY_SLOTS, type StudyDay, type StudySchedule, type StudySlot } from '../types'
import { SectionCard } from './section-card'

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1)

export function ScheduleSection({ schedule }: { schedule: StudySchedule }) {
  const save = useSaveSchedule()
  const [draft, setDraft] = useState<StudySchedule>(schedule)
  const [error, setError] = useState<string>()
  const dirty = JSON.stringify(draft) !== JSON.stringify(schedule)

  const toggle = (day: StudyDay, slot: StudySlot, on: boolean) =>
    setDraft((d) => ({ ...d, [day]: on ? [...d[day], slot] : d[day].filter((s) => s !== slot) }))

  async function onSave() {
    setError(undefined)
    try {
      await save.mutateAsync(draft)
    } catch (e) {
      setError(toApiError(e).message)
    }
  }

  return (
    <SectionCard title="Study schedule" description="When you’re usually free to study. Matching uses this to find overlap with other students.">
      <div className="relative overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="text-left text-muted">
              <th scope="col" className="py-2 pr-1 font-semibold sm:pr-3">Day</th>
              {STUDY_SLOTS.map((s) => (
                <th key={s} scope="col" className="px-1 py-2 text-center text-xs font-semibold sm:px-3 sm:text-sm">{cap(s)}</th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-line">
            {STUDY_DAYS.map((day) => (
              <tr key={day}>
                <th scope="row" className="py-2 pr-1 text-left font-semibold sm:pr-3">{cap(day)}</th>
                {STUDY_SLOTS.map((slot) => (
                  <td key={slot} className="px-1 py-2 text-center sm:px-3">
                    <Checkbox
                      aria-label={`${cap(day)} ${slot}`}
                      checked={draft[day].includes(slot)}
                      onCheckedChange={(c) => toggle(day, slot, c === true)}
                    />
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <FormError message={error} />
      <div>
        <Button type="button" loading={save.isPending} disabled={!dirty} onClick={() => void onSave()}>Save schedule</Button>
      </div>
    </SectionCard>
  )
}
