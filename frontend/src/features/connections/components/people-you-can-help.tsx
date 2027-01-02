import { useQuery } from '@tanstack/react-query'
import { MessageButton } from '@/features/messages/public'
import { connectionListKeys, getPeopleYouCanHelp } from '../api'
import { ConnectButton } from './connect-button'
import { PersonCard } from './person-card'

/**
 * Students who want help with a subject you are strong in. An extra under the suggestions, so it
 * stays out of the way when there is nobody (or the server has no study details for you yet).
 */
export function PeopleYouCanHelp() {
  const query = useQuery({ queryKey: connectionListKeys.canHelp(), queryFn: ({ signal }) => getPeopleYouCanHelp(signal), staleTime: 5 * 60_000, retry: false })
  if (!query.data?.length) return null
  return (
    <section aria-labelledby="sugg-help" className="grid gap-3">
      <h2 id="sugg-help" className="font-title text-xl">People you can help</h2>
      <ul className="grid gap-3 sm:grid-cols-2">
        {query.data.map((e) => (
          <li key={e.user.id}>
            <PersonCard
              user={e.user}
              detail="Wants help with"
              chips={e.match_details.can_help_with.slice(0, 4)}
              actions={<><ConnectButton userId={e.user.id} /><MessageButton userId={e.user.id} /></>}
            />
          </li>
        ))}
      </ul>
    </section>
  )
}
