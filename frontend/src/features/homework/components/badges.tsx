import { Badge } from '@/components/ui/badge'
import type { AssignmentStatus, HelpStatus, Urgency } from '../types'

type Tone = 'neutral' | 'success' | 'info' | 'primary' | 'warning' | 'danger'

const URGENCY: Record<Urgency, { label: string; tone: Tone }> = {
  overdue: { label: 'Overdue', tone: 'danger' },
  urgent: { label: 'Due within a day', tone: 'warning' },
  soon: { label: 'Due within 2 days', tone: 'warning' },
  this_week: { label: 'Due this week', tone: 'info' },
  upcoming: { label: 'Upcoming', tone: 'neutral' },
}
const ASSIGNMENT: Record<AssignmentStatus, { label: string; tone: Tone }> = {
  not_started: { label: 'Not started', tone: 'neutral' },
  in_progress: { label: 'In progress', tone: 'info' },
  completed: { label: 'Completed', tone: 'success' },
}
const HELP: Record<HelpStatus, { label: string; tone: Tone }> = {
  pending: { label: 'Waiting for a solution', tone: 'neutral' },
  submitted: { label: 'Solution sent', tone: 'info' },
  reviewed: { label: 'Reviewed', tone: 'primary' },
  completed: { label: 'Completed', tone: 'success' },
}

export const UrgencyBadge = ({ level }: { level: Urgency }) => <Badge tone={(URGENCY[level] ?? URGENCY.upcoming).tone}>{(URGENCY[level] ?? URGENCY.upcoming).label}</Badge>
export const AssignmentStatusBadge = ({ status }: { status: AssignmentStatus }) => <Badge tone={(ASSIGNMENT[status] ?? ASSIGNMENT.not_started).tone}>{(ASSIGNMENT[status] ?? ASSIGNMENT.not_started).label}</Badge>
export const HelpStatusBadge = ({ status }: { status: HelpStatus }) => <Badge tone={(HELP[status] ?? HELP.pending).tone}>{(HELP[status] ?? HELP.pending).label}</Badge>
export const DifficultyBadge = ({ difficulty }: { difficulty: string }) => (
  <Badge tone={difficulty === 'hard' ? 'danger' : difficulty === 'easy' ? 'success' : 'neutral'}>{difficulty.charAt(0).toUpperCase() + difficulty.slice(1)}</Badge>
)
