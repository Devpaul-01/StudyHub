import { useSearchParams } from 'react-router'
import { QueryBoundary } from '@/components/feedback/query-boundary'
import { PageHeader } from '@/components/ui/page-header'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { AcademicSection } from '../components/academic-section'
import { AvatarSection } from '../components/avatar-section'
import { ConnectionsSection, PrivacySection } from '../components/privacy-section'
import { ProfileSection } from '../components/profile-section'
import { ScheduleSection } from '../components/schedule-section'
import { SkillsSection } from '../components/skills-section'
import { useAcademicInfo, useMyProfile, useSchedule, useVisibility } from '../hooks/use-settings'

const SECTIONS = [
  { id: 'profile', label: 'Profile' },
  { id: 'avatar', label: 'Picture' },
  { id: 'academic', label: 'Academic' },
  { id: 'skills', label: 'Skills & goals' },
  { id: 'schedule', label: 'Schedule' },
  { id: 'privacy', label: 'Privacy' },
  { id: 'connections', label: 'Connections' },
] as const
type SectionId = (typeof SECTIONS)[number]['id']

const isSection = (v: string | null): v is SectionId => SECTIONS.some((s) => s.id === v)

/** `/settings?section=` */
export function SettingsPage() {
  const [params, setParams] = useSearchParams()
  const raw = params.get('section')
  const section: SectionId = isSection(raw) ? raw : 'profile'

  return (
    <>
      <PageHeader title="Settings" description="Your profile, study details and privacy." />
      <Tabs value={section} onValueChange={(v) => setParams({ section: v }, { replace: true })}>
        <TabsList aria-label="Settings sections">
          {SECTIONS.map((s) => (
            <TabsTrigger key={s.id} value={s.id}>{s.label}</TabsTrigger>
          ))}
        </TabsList>
        <div className="max-w-2xl">
          <TabsContent value="profile"><ProfileTab /></TabsContent>
          <TabsContent value="avatar"><AvatarTab /></TabsContent>
          <TabsContent value="academic"><AcademicTab /></TabsContent>
          <TabsContent value="skills"><SkillsTab /></TabsContent>
          <TabsContent value="schedule"><ScheduleTab /></TabsContent>
          <TabsContent value="privacy"><PrivacyTab /></TabsContent>
          <TabsContent value="connections"><ConnectionsTab /></TabsContent>
        </div>
      </Tabs>
    </>
  )
}

function ProfileTab() {
  return <QueryBoundary query={useMyProfile()}>{(p) => <ProfileSection key={`${p.name}|${p.bio}|${p.department}|${p.class_level}`} profile={p} />}</QueryBoundary>
}
function AvatarTab() {
  return <QueryBoundary query={useMyProfile()}>{(p) => <AvatarSection profile={p} />}</QueryBoundary>
}
function AcademicTab() {
  return <QueryBoundary query={useAcademicInfo()}>{(a) => <AcademicSection key={JSON.stringify(a)} info={a} />}</QueryBoundary>
}
function SkillsTab() {
  return <QueryBoundary query={useMyProfile()}>{(p) => <SkillsSection profile={p} />}</QueryBoundary>
}
function ScheduleTab() {
  return <QueryBoundary query={useSchedule()}>{(s) => <ScheduleSection key={JSON.stringify(s)} schedule={s} />}</QueryBoundary>
}
function PrivacyTab() {
  return <QueryBoundary query={useVisibility()}>{(v) => <PrivacySection visibility={v} />}</QueryBoundary>
}
function ConnectionsTab() {
  return <QueryBoundary query={useMyProfile()}>{(p) => <ConnectionsSection profile={p} />}</QueryBoundary>
}
