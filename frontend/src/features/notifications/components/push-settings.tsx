import { Switch } from '@/components/ui/checkbox'
import { Card, CardBody, CardHeader, CardTitle } from '@/components/ui/card'
import { usePush } from '../hooks/use-push'

const MESSAGES = {
  unsupported: "This browser can't receive push notifications. Try Chrome, Edge or Firefox, or add StudyHub to your home screen.",
  blocked: 'Notifications are blocked for this site. Allow them in your browser settings, then come back here to turn push on.',
} as const

/** Push opt-in for this device. Hidden entirely when the build has no Firebase config. */
export function PushSettings() {
  const { state, busy, enable, disable } = usePush()
  if (state === 'unconfigured') return null
  const on = state === 'on'

  return (
    <Card>
      <CardHeader><CardTitle>On this device</CardTitle></CardHeader>
      <CardBody>
        <div className="flex items-start justify-between gap-4">
          <div className="grid gap-0.5">
            <span id="push-label" className="font-semibold">Push notifications</span>
            <span id="push-hint" className="text-sm text-muted">
              {state === 'unsupported' || state === 'blocked' ? MESSAGES[state] : 'Get notified about messages, requests and replies even when StudyHub is closed.'}
            </span>
          </div>
          <Switch
            checked={on}
            disabled={busy || state === 'unsupported' || state === 'blocked'}
            aria-labelledby="push-label"
            aria-describedby="push-hint"
            onCheckedChange={(next) => void (next ? enable() : disable())}
          />
        </div>
      </CardBody>
    </Card>
  )
}
