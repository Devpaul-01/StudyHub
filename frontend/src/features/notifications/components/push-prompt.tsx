import { BellRing, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { useCurrentUser } from '@/core/auth/use-auth'
import { usePersistentState } from '@/lib/use-persistent-state'
import { usePush } from '../hooks/use-push'

/** A one-line invitation to turn on push, shown only where it can work and until it is dismissed. */
export function PushPrompt() {
  const me = useCurrentUser()
  const { state, busy, enable } = usePush()
  const [dismissed, setDismissed] = usePersistentState(`push-prompt-dismissed:${me.id}`, false)
  if (state !== 'off' || dismissed) return null

  return (
    <Card className="mb-4 flex items-center gap-3 p-3">
      <BellRing className="size-5 shrink-0 text-primary" aria-hidden="true" />
      <p className="flex-1 text-sm">Get notified about messages and replies even when StudyHub is closed.</p>
      <Button size="sm" loading={busy} onClick={() => void enable()}>Turn on</Button>
      <Button variant="ghost" size="icon" aria-label="Dismiss" onClick={() => setDismissed(true)}><X aria-hidden="true" /></Button>
    </Card>
  )
}
