import { Checkbox } from '@/components/ui/checkbox'

export const WEEKDAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'] as const
export const TIME_SLOTS = ['morning', 'afternoon', 'evening'] as const

/** `{ Monday: ['morning', 'evening'] }`: the shape `POST /student/onboard/<email>` takes. Days with no slots are absent. */
export type Schedule = Record<string, string[]>

/** When the person usually studies: days down the side, time of day across the top. */
export function StudySchedule({ value, onChange }: { value: Schedule; onChange: (next: Schedule) => void }) {
  const toggle = (day: string, slot: string, on: boolean) => {
    const slots = new Set(value[day] ?? [])
    if (on) slots.add(slot)
    else slots.delete(slot)
    const next = { ...value }
    if (slots.size) next[day] = TIME_SLOTS.filter((s) => slots.has(s))
    else delete next[day]
    onChange(next)
  }

  return (
    <fieldset className="grid gap-2">
      <legend className="mb-1 text-sm font-semibold">When you usually study</legend>
      <table className="w-full text-sm">
        <thead>
          <tr className="text-left text-muted">
            <th scope="col" className="py-1 pr-2 font-normal">
              <span className="sr-only">Day</span>
            </th>
            {TIME_SLOTS.map((s) => (
              <th key={s} scope="col" className="px-2 py-1 text-center font-normal capitalize">
                {s}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {WEEKDAYS.map((day) => (
            <tr key={day} className="border-t border-line">
              <th scope="row" className="py-2 pr-2 text-left font-normal">
                {day}
              </th>
              {TIME_SLOTS.map((slot) => (
                <td key={slot} className="px-2 py-2 text-center">
                  <Checkbox
                    aria-label={`${day} ${slot}`}
                    checked={value[day]?.includes(slot) ?? false}
                    onCheckedChange={(c) => toggle(day, slot, c === true)}
                  />
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </fieldset>
  )
}
