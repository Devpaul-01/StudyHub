import { Flame, History, Sparkles, Trophy, X } from 'lucide-react'
import { Link } from 'react-router'
import { paths } from '@/app/paths'
import { UserAvatar } from '@/components/ui/avatar'
import { Button } from '@/components/ui/button'
import { Card, CardBody } from '@/components/ui/card'
import { formatCompact } from '@/lib/format'
import { useDiscovery, useSearchHistory } from '../hooks'

function Section({ icon: Icon, title, action, children }: { icon: typeof Flame; title: string; action?: React.ReactNode; children: React.ReactNode }) {
  return (
    <section className="grid gap-2" aria-label={title}>
      <div className="flex items-center gap-2">
        <Icon className="size-4 text-muted" aria-hidden="true" />
        <h2 className="flex-1 text-sm font-bold">{title}</h2>
        {action}
      </div>
      {children}
    </section>
  )
}

/** What you see before you've typed anything: recent searches, then what's moving on campus. */
export function SearchHome({ onPick }: { onPick: (q: string) => void }) {
  const { query: history, clear } = useSearchHistory()
  const { trending, contributors, forYou } = useDiscovery()
  const recent = history.data ?? []

  return (
    <div className="grid gap-6">
      {recent.length > 0 ? (
        <Section
          icon={History}
          title="Recent searches"
          action={
            <Button variant="link" className="text-sm" onClick={() => clear.mutate()}>
              Clear
            </Button>
          }
        >
          <ul className="flex flex-wrap gap-2">
            {recent.map((q) => (
              <li key={q}>
                <button type="button" className="rounded-md border border-line bg-surface px-3 py-1.5 text-sm hover:bg-sunken" onClick={() => onPick(q)}>
                  {q}
                </button>
              </li>
            ))}
          </ul>
        </Section>
      ) : null}

      {(trending.data ?? []).length > 0 ? (
        <Section icon={Flame} title="Trending posts">
          <ul className="grid gap-2">
            {(trending.data ?? []).slice(0, 5).map((p) => (
              <li key={p.id}>
                <Card>
                  <Link to={paths.post(p.id)} className="block rounded-lg hover:bg-sunken/50">
                    <CardBody className="grid gap-0.5 py-3">
                      <p className="font-semibold break-words">{p.title}</p>
                      <p className="text-sm text-muted">
                        {p.author.name} · {formatCompact(p.likes_count)} likes · {formatCompact(p.comments_count)} comments
                      </p>
                    </CardBody>
                  </Link>
                </Card>
              </li>
            ))}
          </ul>
        </Section>
      ) : null}

      {(contributors.data ?? []).length > 0 ? (
        <Section icon={Trophy} title="Top contributors">
          <ul className="grid gap-2 sm:grid-cols-2">
            {(contributors.data ?? []).map((c) => (
              <li key={c.id}>
                <Card>
                  {c.username ? (
                    <Link to={paths.profile(c.username)} className="flex items-center gap-3 rounded-lg p-3 hover:bg-sunken/50">
                      <UserAvatar name={c.name} src={c.avatar} size="sm" />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-sm font-semibold">{c.name}</span>
                        <span className="block truncate text-xs text-muted">{[c.reputation_level, c.department].filter(Boolean).join(' · ')}</span>
                      </span>
                      <span className="text-sm font-semibold">{formatCompact(c.reputation)}</span>
                    </Link>
                  ) : null}
                </Card>
              </li>
            ))}
          </ul>
        </Section>
      ) : null}

      {(forYou.data?.posts.length ?? 0) + (forYou.data?.threads.length ?? 0) > 0 ? (
        <Section icon={Sparkles} title="Suggested for you">
          <ul className="grid gap-2">
            {forYou.data?.posts.slice(0, 3).map((p) => (
              <li key={`p${p.id}`}>
                <Link to={paths.post(p.id)} className="block rounded-md border border-line bg-surface px-3 py-2 text-sm font-semibold hover:bg-sunken">
                  {p.title}
                </Link>
              </li>
            ))}
            {forYou.data?.threads.slice(0, 3).map((t) => (
              <li key={`t${t.id}`}>
                <Link to={paths.thread(t.id)} className="block rounded-md border border-line bg-surface px-3 py-2 text-sm hover:bg-sunken">
                  <span className="font-semibold">{t.title}</span> <span className="text-muted">· thread · {t.member_count}/{t.max_members}</span>
                </Link>
              </li>
            ))}
          </ul>
        </Section>
      ) : null}
    </div>
  )
}

export function ClearButton({ onClick }: { onClick: () => void }) {
  return (
    <button type="button" aria-label="Clear search" className="inline-flex size-8 items-center justify-center rounded-md text-muted hover:bg-sunken hover:text-fg" onClick={onClick}>
      <X className="size-4" aria-hidden="true" />
    </button>
  )
}
