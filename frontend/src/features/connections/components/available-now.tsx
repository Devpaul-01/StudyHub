import { useQuery } from '@tanstack/react-query'
import { Clock } from 'lucide-react'
import { useState } from 'react'
import { QueryBoundary } from '@/components/feedback/query-boundary'
import { Button } from '@/components/ui/button'
import { EmptyState } from '@/components/ui/empty-state'
import { Input } from '@/components/ui/input'
import { MessageButton } from '@/features/messages/public'
import { connectionListKeys, getAvailableNow } from '../api'
import type { AvailableEntry } from '../types'
import { PersonCard } from './person-card'

const reasons = ({ availability }: AvailableEntry, subject: string) =>
  [
    availability.can_help_with_subject ? `Strong in ${subject}` : null,
    availability.is_online ? 'Online' : null,
    availability.schedule_available ? 'Usually studies now' : null,
  ].filter(Boolean).join(' · ')

/** Who you could study with right now, optionally looking for help with one subject. */
export function AvailableNow() {
  const [draft, setDraft] = useState('')
  const [subject, setSubject] = useState('')
  const query = useQuery({ queryKey: connectionListKeys.availableNow(subject), queryFn: ({ signal }) => getAvailableNow(subject, signal), staleTime: 30_000 })

  return (
    <div className="grid gap-4">
      <form role="search" className="flex max-w-sm gap-2" onSubmit={(e) => { e.preventDefault(); setSubject(draft.trim()) }}>
        <Input aria-label="Subject you need help with" placeholder="Subject you need help with (optional)" maxLength={100} value={draft} onChange={(e) => setDraft(e.target.value)} />
        <Button type="submit" variant="secondary">Check</Button>
      </form>
      <QueryBoundary
        query={query}
        isEmpty={(rows) => rows.length === 0}
        empty={<EmptyState icon={Clock} title="Nobody is free right now" description="Connections show up here when they are online or it is one of their usual study times." />}
      >
        {(rows) => (
          <ul className="grid gap-3 sm:grid-cols-2">
            {rows.map((e) => (
              <li key={e.user.id}>
                <PersonCard user={e.user} detail={reasons(e, subject)} chips={e.onboarding_details?.strong_subjects} actions={<MessageButton userId={e.user.id} />} />
              </li>
            ))}
          </ul>
        )}
      </QueryBoundary>
    </div>
  )
}
