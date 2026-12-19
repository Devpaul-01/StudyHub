import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Clock, HandHelping } from 'lucide-react'
import { Link, useParams } from 'react-router'
import { paths } from '@/app/paths'
import { QueryBoundary } from '@/components/feedback/query-boundary'
import { Badge } from '@/components/ui/badge'
import { Breadcrumbs } from '@/components/ui/breadcrumbs'
import { Button } from '@/components/ui/button'
import { Card, CardBody, CardHeader, CardTitle } from '@/components/ui/card'
import { UserAvatar } from '@/components/ui/avatar'
import { EmptyState } from '@/components/ui/empty-state'
import { ErrorState } from '@/components/ui/error-state'
import { PageHeader } from '@/components/ui/page-header'
import { MessageButton } from '@/features/messages/public'
import { formatDateTime, formatRelativeTime } from '@/lib/format'
import { useDocumentTitle } from '@/lib/use-document-title'
import { getHelpRequest, getHelpVolunteers, helpKeys, volunteerForHelp } from '../api'
import type { HelpRequest } from '../types'

export function HelpRequestPage() {
  const { requestId } = useParams()
  const id = Number(requestId)
  const valid = Number.isInteger(id) && id > 0
  const query = useQuery({ queryKey: helpKeys.detail(id), queryFn: ({ signal }) => getHelpRequest(id, signal), enabled: valid })
  useDocumentTitle(query.data?.subject ?? 'Help request')

  if (!valid) return <ErrorState title="Help request not found" description="This link doesn't point to a help request." />

  return (
    <div className="grid gap-4">
      <Breadcrumbs items={[{ label: 'Connections', to: paths.connections }, { label: 'Help request' }]} />
      <QueryBoundary query={query}>{(help) => <HelpDetail help={help} />}</QueryBoundary>
    </div>
  )
}

function HelpDetail({ help }: { help: HelpRequest }) {
  const active = help.status === 'active'
  return (
    <>
      <PageHeader
        title={help.subject}
        description={help.is_requester ? 'Your request for help' : help.requester ? `Asked by ${help.requester.name}` : undefined}
        actions={<Badge tone={active ? 'success' : 'neutral'}>{active ? 'Open' : help.status === 'expired' ? 'Expired' : 'Closed'}</Badge>}
      />
      <Card>
        <CardBody className="grid gap-4">
          {help.requester ? (
            <div className="flex items-center gap-3">
              <UserAvatar name={help.requester.name} src={help.requester.avatar} size="md" />
              <div className="grid">
                <Link to={paths.profile(help.requester.username)} className="font-bold hover:underline">{help.requester.name}</Link>
                <span className="text-sm text-muted">@{help.requester.username}</span>
              </div>
            </div>
          ) : null}
          {help.message ? <p className="break-words whitespace-pre-wrap">{help.message}</p> : <p className="text-muted">No extra details were added.</p>}
          {help.expires_at ? (
            <p className="flex items-center gap-2 text-sm text-muted">
              <Clock className="size-4" aria-hidden="true" />
              {active ? `Open until ${formatDateTime(help.expires_at)} (${formatRelativeTime(help.expires_at)})` : `Closed ${formatRelativeTime(help.expires_at)}`}
            </p>
          ) : null}
          {!help.is_requester ? <VolunteerAction help={help} /> : null}
        </CardBody>
      </Card>
      {help.is_requester ? <Volunteers requestId={help.id} /> : null}
    </>
  )
}

function VolunteerAction({ help }: { help: HelpRequest }) {
  const qc = useQueryClient()
  const volunteer = useMutation({
    mutationFn: () => volunteerForHelp(help.id),
    meta: { successMessage: "Thanks! We've let them know you can help." },
    onSettled: () => qc.invalidateQueries({ queryKey: helpKeys.all }),
  })
  const active = help.status === 'active'
  return (
    <div className="flex flex-wrap items-center gap-2">
      {help.has_volunteered ? (
        <Badge tone="success">You offered to help</Badge>
      ) : (
        <Button loading={volunteer.isPending} disabled={!active} onClick={() => volunteer.mutate()}>
          <HandHelping aria-hidden="true" />I can help
        </Button>
      )}
      {help.requester ? <MessageButton userId={help.requester.id} size="md" /> : null}
      {!active && !help.has_volunteered ? <span className="text-sm text-muted">This request is no longer open.</span> : null}
    </div>
  )
}

function Volunteers({ requestId }: { requestId: number }) {
  const query = useQuery({ queryKey: helpKeys.sub('volunteers', requestId), queryFn: ({ signal }) => getHelpVolunteers(requestId, signal) })
  return (
    <Card>
      <CardHeader>
        <CardTitle>People who can help{query.data ? ` (${query.data.total_volunteers})` : ''}</CardTitle>
      </CardHeader>
      <CardBody>
        <QueryBoundary
          query={query}
          isEmpty={(d) => d.volunteers.length === 0}
          empty={<EmptyState icon={HandHelping} title="No one yet" description="You'll be notified as soon as someone offers to help." />}
        >
          {(d) => (
            <ul className="grid gap-3">
              {d.volunteers.map((v) => (
                <li key={v.user_id} className="flex items-center gap-3">
                  <UserAvatar name={v.name} src={v.avatar} size="md" />
                  <div className="grid min-w-0 flex-1">
                    <Link to={paths.profile(v.username)} className="truncate font-bold hover:underline">{v.name}</Link>
                    <span className="text-sm text-muted">{formatRelativeTime(v.volunteered_at)}</span>
                  </div>
                  <MessageButton userId={v.user_id} />
                </li>
              ))}
            </ul>
          )}
        </QueryBoundary>
      </CardBody>
    </Card>
  )
}
