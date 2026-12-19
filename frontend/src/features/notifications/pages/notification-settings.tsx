import { useQuery } from '@tanstack/react-query'
import { QueryBoundary } from '@/components/feedback/query-boundary'
import { Switch } from '@/components/ui/checkbox'
import { Card, CardBody, CardHeader, CardTitle } from '@/components/ui/card'
import { Breadcrumbs } from '@/components/ui/breadcrumbs'
import { PageHeader } from '@/components/ui/page-header'
import { paths } from '@/app/paths'
import { getNotificationSettings, notificationSettingsKey } from '../api'
import { PushSettings } from '../components/push-settings'
import { useUpdateNotificationSetting } from '../hooks/use-notification-actions'
import type { SettingName } from '../types'

const ROWS: { setting: SettingName; label: string; hint: string }[] = [
  { setting: 'enable_notification', label: 'Notifications', hint: 'Show likes, comments, requests and mentions in your notifications.' },
  { setting: 'enable_notification_sound', label: 'Sound', hint: 'Play a sound when a new notification arrives while StudyHub is open.' },
]

export function NotificationSettingsPage() {
  const query = useQuery({ queryKey: notificationSettingsKey(), queryFn: ({ signal }) => getNotificationSettings(signal) })
  const update = useUpdateNotificationSetting()

  return (
    <div className="grid gap-4">
      <Breadcrumbs items={[{ label: 'Notifications', to: paths.notifications }, { label: 'Settings' }]} />
      <PageHeader title="Notification settings" />
      <Card>
        <CardHeader><CardTitle>In the app</CardTitle></CardHeader>
        <CardBody>
          <QueryBoundary query={query}>
            {(settings) => (
              <ul className="grid gap-4">
                {ROWS.map((r) => (
                  <li key={r.setting} className="flex items-start justify-between gap-4">
                    <div className="grid gap-0.5">
                      <span id={`${r.setting}-label`} className="font-semibold">{r.label}</span>
                      <span id={`${r.setting}-hint`} className="text-sm text-muted">{r.hint}</span>
                    </div>
                    <Switch checked={settings[r.setting]} aria-labelledby={`${r.setting}-label`} aria-describedby={`${r.setting}-hint`} onCheckedChange={(value) => update.mutate({ setting: r.setting, value })} />
                  </li>
                ))}
              </ul>
            )}
          </QueryBoundary>
        </CardBody>
      </Card>
      <PushSettings />
    </div>
  )
}
