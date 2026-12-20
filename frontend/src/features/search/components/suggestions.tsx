import { FileText, MessagesSquare, User } from 'lucide-react'
import { Link } from 'react-router'
import { paths } from '@/app/paths'
import { useSuggestions } from '../hooks'

const ICON = { user: User, post: FileText, thread: MessagesSquare } as const

/** Quick matches under the search box. Each one goes straight to its page; Enter runs the full search. */
export function Suggestions({ q, onNavigate }: { q: string; onNavigate: () => void }) {
  const query = useSuggestions(q)
  const items = query.data ?? []
  if (items.length === 0) return null
  return (
    <ul aria-label="Suggestions" className="absolute inset-x-0 top-full z-20 mt-1 max-h-80 overflow-y-auto rounded-md border border-line bg-surface py-1 shadow-lg">
      {items.map((s) => {
        const Icon = ICON[s.type] ?? FileText
        const to = s.type === 'user' ? paths.profile(s.text) : s.type === 'thread' ? paths.thread(s.id) : paths.post(s.id)
        return (
          <li key={`${s.type}-${s.id}`}>
            <Link to={to} onClick={onNavigate} className="flex items-center gap-2 px-3 py-2 text-sm hover:bg-sunken">
              <Icon className="size-4 shrink-0 text-muted" aria-hidden="true" />
              <span className="min-w-0 flex-1 truncate">{s.type === 'user' ? s.display.replace(/^@/, '@') : s.text}</span>
              <span className="text-xs text-muted capitalize">{s.type}</span>
            </Link>
          </li>
        )
      })}
    </ul>
  )
}
