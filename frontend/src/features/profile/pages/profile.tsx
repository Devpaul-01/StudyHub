import { Lock, Pencil } from 'lucide-react'
import { useState } from 'react'
import { Link, useParams } from 'react-router'
import { paths } from '@/app/paths'
import { QueryBoundary } from '@/components/feedback/query-boundary'
import { UserAvatar } from '@/components/ui/avatar'
import { Button } from '@/components/ui/button'
import { EmptyState } from '@/components/ui/empty-state'
import { InfoBanner } from '@/components/ui/form-error'
import { PageHeader } from '@/components/ui/page-header'
import { useCurrentUser } from '@/core/auth/use-auth'
import { formatDate, formatRelativeTime } from '@/lib/format'
import { useDocumentTitle } from '@/lib/use-document-title'
import { RelationshipActions } from '../components/relationship-actions'
import { BadgeList, PostList, Section, StatGrid, StreakBadge, TagList, ThreadList } from '../components/profile-sections'
import { ReputationBadge } from '../components/reputation-badge'
import { usePinPost, useProfile } from '../hooks/use-profile'
import type { PrivateProfile, ProfilePost, PublicProfile } from '../types'

/** `/u/:username` */
export function ProfilePage() {
  const { username = '' } = useParams()
  return <ProfileScreen username={username} />
}

/** `/profile`: the signed-in user's own profile (same screen as `/u/<me>`). */
export function MyProfilePage() {
  const me = useCurrentUser()
  if (!me.username) {
    return <EmptyState title="Choose a username first" description="Your profile has an address once you pick a username." action={<Button asChild><Link to={paths.completeRegistration}>Finish registration</Link></Button>} />
  }
  return <ProfileScreen username={me.username} />
}

function ProfileScreen({ username }: { username: string }) {
  const query = useProfile(username)
  useDocumentTitle(query.data?.user.name)
  return (
    <QueryBoundary query={query}>
      {(profile) => (profile.type === 'private' ? <PrivateView profile={profile} /> : <PublicView profile={profile} />)}
    </QueryBoundary>
  )
}

function Identity({ avatar, name, children }: { avatar: string | null; name: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-4 sm:flex-row sm:items-start">
      <UserAvatar name={name} src={avatar} size="xl" />
      <div className="min-w-0 flex-1">{children}</div>
    </div>
  )
}

function PublicView({ profile }: { profile: PublicProfile }) {
  const { user } = profile
  const own = profile.is_own_profile
  const pin = usePinPost(user.username)
  const [pendingId, setPendingId] = useState<number>()
  const academic = [user.department, user.class_level].filter(Boolean).join(' · ')

  const togglePin = (post: ProfilePost) => {
    setPendingId(post.id)
    pin.mutate({ postId: post.id, pinned: !!post.is_pinned }, { onSettled: () => setPendingId(undefined) })
  }

  return (
    <div className="grid grid-cols-1 gap-6">
      <Identity avatar={user.avatar} name={user.name}>
        <PageHeader
          className="mb-0 border-b-0 pb-0"
          title={user.name}
          meta={
            <>
              <ReputationBadge level={user.reputation_level} />
              <StreakBadge days={user.login_streak} />
            </>
          }
          description={
            <>
              <span className="block">@{user.username}{academic ? ` · ${academic}` : ''}</span>
              {user.bio ? <span className="mt-1 block whitespace-pre-line break-words text-fg">{user.bio}</span> : null}
            </>
          }
          actions={
            own ? (
              <Button asChild variant="secondary">
                <Link to={paths.settings}>
                  <Pencil aria-hidden="true" /> Edit profile
                </Link>
              </Button>
            ) : (
              <RelationshipActions userId={user.id} />
            )
          }
        />
        <p className="mt-3 text-sm text-muted">
          Joined {formatDate(user.joined_at)}
          {user.last_active ? ` · active ${formatRelativeTime(user.last_active)}` : ''}
        </p>
      </Identity>

      <StatGrid stats={profile.stats} />

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <Section title="Skills"><TagList items={profile.skills} empty={own ? 'Add skills in Settings.' : 'No skills listed.'} /></Section>
        <Section title="Learning goals"><TagList items={profile.learning_goals} empty={own ? 'Add goals in Settings.' : 'No goals listed.'} /></Section>
      </div>

      <Section title="Badges"><BadgeList badges={profile.badges} /></Section>
      <Section title="Posts"><PostList posts={profile.recent_posts} onTogglePin={own ? togglePin : undefined} pendingId={pendingId} /></Section>
      <Section title="Active threads"><ThreadList threads={profile.active_threads} /></Section>
    </div>
  )
}

function PrivateView({ profile }: { profile: PrivateProfile }) {
  const { user } = profile
  const academic = [user.department, user.class_level].filter(Boolean).join(' · ')
  return (
    <div className="grid grid-cols-1 gap-6">
      <Identity avatar={user.avatar} name={user.name}>
        <PageHeader
          className="mb-0 border-b-0 pb-0"
          title={user.name}
          meta={<Lock aria-label="Private profile" className="size-5 text-muted" />}
          description={`@${user.username}${academic ? ` · ${academic}` : ''}`}
          actions={<RelationshipActions userId={user.id} />}
        />
        {profile.last_active ? <p className="mt-3 text-sm text-muted">Active {formatRelativeTime(profile.last_active)}</p> : null}
      </Identity>
      <InfoBanner>{profile.privacy.message}</InfoBanner>
      <Section title="Pinned posts">
        <PostList posts={user.pinned_posts.map((p) => ({ ...p, likes_count: 0, comments_count: 0, is_solved: false, is_pinned: true }))} hideCounts />
      </Section>
    </div>
  )
}
