import { Switch } from '@/components/ui/checkbox'
import { Label } from '@/components/ui/field'
import { useSaveConnectionSound, useSaveVisibility } from '../hooks/use-settings'
import type { MyProfile, Visibility } from '../types'
import { SectionCard } from './section-card'

const ROWS: { key: keyof Visibility; label: string; hint: string }[] = [
  { key: 'set_profile_private', label: 'Private profile', hint: 'Only your connections see your full profile. Everyone else sees your name, department and pinned posts.' },
  { key: 'show_active_status', label: 'Show when I’m active', hint: 'Lets others see your last-active time and login streak.' },
  { key: 'show_in_activity_feed', label: 'Appear in the activity feed', hint: 'Your public activity can show up in the live feed.' },
  { key: 'show_connections_in_activity_feed', label: 'Announce new connections', hint: 'Show “you connected with someone” in the activity feed.' },
]

function Row({ id, label, hint, checked, onChange }: { id: string; label: string; hint: string; checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <div className="flex items-start justify-between gap-4">
      <div className="grid grid-cols-1 gap-0.5">
        <Label htmlFor={id}>{label}</Label>
        <p id={`${id}-hint`} className="text-sm text-muted">{hint}</p>
      </div>
      <Switch id={id} aria-describedby={`${id}-hint`} checked={checked} onCheckedChange={onChange} />
    </div>
  )
}

export function PrivacySection({ visibility }: { visibility: Visibility }) {
  const save = useSaveVisibility()
  return (
    <SectionCard title="Privacy" description="Each switch saves as soon as you flip it.">
      {ROWS.map((r) => (
        <Row key={r.key} id={`vis-${r.key}`} label={r.label} hint={r.hint} checked={visibility[r.key]} onChange={(v) => save.mutate({ [r.key]: v })} />
      ))}
    </SectionCard>
  )
}

export function ConnectionsSection({ profile }: { profile: MyProfile }) {
  const save = useSaveConnectionSound()
  return (
    <SectionCard title="Connections" description="Saves as soon as you flip it.">
      <Row id="conn-sound" label="Play a sound for connection activity" hint="Requests and acceptances make a sound while StudyHub is open." checked={profile.connection_settings.enable_sound} onChange={(v) => save.mutate(v)} />
    </SectionCard>
  )
}
