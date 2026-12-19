import { toApiError } from '@/core/api'
import { useSkillMutations, usePopularSkills } from '../hooks/use-settings'
import { LIMITS, type MyProfile } from '../types'
import { SectionCard } from './section-card'
import { TagEditor } from './tag-editor'

/** Skills and learning goals save immediately, one at a time, like the server does. */
export function SkillsSection({ profile }: { profile: MyProfile }) {
  const m = useSkillMutations()
  const popular = usePopularSkills()
  const busy = m.addSkill.isPending || m.removeSkill.isPending || m.addGoal.isPending || m.removeGoal.isPending
  const errors = [m.addSkill, m.removeSkill, m.addGoal, m.removeGoal].find((x) => x.isError)?.error

  return (
    <SectionCard title="Skills and learning goals" description="Changes save as you make them.">
      <TagEditor
        label="Skills"
        items={profile.skills}
        max={LIMITS.skills}
        maxLength={LIMITS.skill}
        placeholder="e.g. Python"
        suggestions={popular.data}
        disabled={busy}
        onAdd={(v) => m.addSkill.mutateAsync(v).catch(() => undefined)}
        onRemove={(v) => m.removeSkill.mutateAsync(v).catch(() => undefined)}
      />
      <TagEditor
        label="Learning goals"
        items={profile.learning_goals}
        max={LIMITS.goals}
        maxLength={LIMITS.goal}
        placeholder="e.g. Pass Calculus II"
        disabled={busy}
        onAdd={(v) => m.addGoal.mutateAsync(v).catch(() => undefined)}
        onRemove={(v) => m.removeGoal.mutateAsync(v).catch(() => undefined)}
      />
      {errors ? <p role="alert" className="text-sm font-medium text-danger">{toApiError(errors).message}</p> : null}
    </SectionCard>
  )
}
