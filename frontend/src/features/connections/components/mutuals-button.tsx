import { useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import { Link } from 'react-router'
import { paths } from '@/app/paths'
import { QueryBoundary } from '@/components/feedback/query-boundary'
import { UserAvatar } from '@/components/ui/avatar'
import { Dialog, DialogContent } from '@/components/ui/dialog'
import { connectionListKeys, getMutualConnections } from '../api'

/** "3 mutual connections", opening the list of who they are. */
export function MutualsButton({ userId, name, count }: { userId: number; name: string; count: number }) {
  const [open, setOpen] = useState(false)
  const query = useQuery({ queryKey: connectionListKeys.mutuals(userId), queryFn: ({ signal }) => getMutualConnections(userId, signal), enabled: open })
  return (
    <>
      <button type="button" className="cursor-pointer underline underline-offset-2" onClick={() => setOpen(true)}>
        {count} mutual {count === 1 ? 'connection' : 'connections'}
      </button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent title={`People you and ${name} both know`} className="max-w-md">
          <QueryBoundary query={query}>
            {(data) => (
              <ul className="grid gap-2">
                {data.mutual_connections.map(({ user }) => (
                  <li key={user.id} className="flex items-center gap-3">
                    <UserAvatar name={user.name} src={user.avatar} size="sm" />
                    <Link to={paths.profile(user.username)} className="truncate font-bold hover:underline">{user.name}</Link>
                    <span className="truncate text-sm text-muted">@{user.username}</span>
                  </li>
                ))}
              </ul>
            )}
          </QueryBoundary>
        </DialogContent>
      </Dialog>
    </>
  )
}
