import { Link } from 'react-router'
import { UserAvatar } from '@/components/ui/avatar'
import { paths } from '@/app/paths'
import { cn } from '@/lib/cn'

/** The fields every backend payload that embeds a person carries (post author, search hit, member…). */
export interface UserLinkUser {
  name: string
  /** Pending accounts have none; the name is then shown without a link. */
  username?: string | null
  avatar?: string | null
}

export interface UserLinkProps {
  /** `null`/`undefined` is a deleted or hidden author (`post.author` can be `null`). */
  user: UserLinkUser | null | undefined
  size?: 'xs' | 'sm' | 'md'
  /** Show the name only. */
  hideAvatar?: boolean
  className?: string
}

/** Avatar and name linking to the person's profile. Safe to render with partial or missing data. */
export function UserLink({ user, size = 'sm', hideAvatar, className }: UserLinkProps) {
  if (!user) return <span className={cn('text-muted', className)}>Unknown user</span>

  const content = (
    <>
      {hideAvatar ? null : (
        // Decorative: the visible name already labels the link.
        <span aria-hidden="true" className="inline-flex">
          <UserAvatar name={user.name} src={user.avatar} size={size} />
        </span>
      )}
      <span className="min-w-0 truncate font-semibold">{user.name}</span>
    </>
  )
  const base = 'inline-flex min-w-0 items-center gap-2 rounded-sm'

  if (!user.username) return <span className={cn(base, className)}>{content}</span>
  return (
    <Link to={paths.profile(user.username)} className={cn(base, 'text-fg hover:underline underline-offset-4', className)}>
      {content}
    </Link>
  )
}
