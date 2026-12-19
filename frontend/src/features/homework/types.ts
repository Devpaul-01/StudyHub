/** Checked against `routes/student/homework_system.py` and `services/homework_service.py`. */
export const ASSIGNMENT_STATUSES = ['not_started', 'in_progress', 'completed'] as const
export const DIFFICULTIES = ['easy', 'medium', 'hard'] as const
export const HELP_STATUSES = ['pending', 'submitted', 'reviewed', 'completed'] as const
export const REACTIONS = ['thanks', 'lifesaver', 'mindblown', 'perfect'] as const

export type AssignmentStatus = (typeof ASSIGNMENT_STATUSES)[number]
export type Difficulty = (typeof DIFFICULTIES)[number]
export type HelpStatus = (typeof HELP_STATUSES)[number]
export type Reaction = (typeof REACTIONS)[number]
export type Urgency = 'overdue' | 'urgent' | 'soon' | 'this_week' | 'upcoming'

export interface Resource {
  url: string
  type: string
}

export interface Assignment {
  id: number
  title: string
  subject: string
  description: string
  due_date: string
  difficulty: string
  resources: Resource[]
  status: AssignmentStatus
  priority_score: number
  estimated_hours: number | null
  time_spent_minutes: number | null
  hours_until_due: number
  is_overdue: boolean
  urgency_level: Urgency
  created_at: string
  completed_at: string | null
  is_shared: boolean
  help_requests_count: number
}

export interface AssignmentPage {
  assignments: Assignment[]
  total: number
  next_cursor: string | null
  has_more: boolean
  suggestions: unknown[]
  stats: { not_started: number; in_progress: number; completed: number; overdue: number; shared_for_help: number }
}

export interface Person {
  id: number
  username: string | null
  name: string
  avatar: string | null
  department?: string | null
}

export interface FeedItem {
  id: number
  title: string
  subject: string
  description: string
  difficulty: string
  due_date: string
  estimated_hours: number | null
  hours_until_due: number
  is_overdue: boolean
  urgency_level: Urgency
  priority_score: number
  student: Person | null
  help_count: number
  already_helping: boolean
  my_help_status: HelpStatus | null
  my_submission_id: number | null
  created_at: string
}

export interface FeedPage {
  homework: FeedItem[]
  total: number
  next_cursor: string | null
  has_more: boolean
  available_subjects?: string[]
  message?: string
}

export interface HelpRequest {
  id: number
  assignment_id: number | null
  title: string
  subject: string
  difficulty: string
  status: HelpStatus
  helper: Person | null
  solution_submitted: boolean
  feedback_received: boolean
  created_at: string
  submitted_at: string | null
  feedback_at: string | null
  assignment_due_date: string | null
}
export type StatusCounts = Record<HelpStatus, number>
export interface HelpRequestList { help_requests: HelpRequest[]; total: number; stats: StatusCounts }

export interface HelpingItem {
  id: number
  assignment_id: number | null
  title: string
  subject: string
  difficulty: string
  description: string
  status: HelpStatus
  student: Person | null
  solution_submitted: boolean
  feedback_given: boolean
  created_at: string
  submitted_at: string | null
  assignment_due_date: string | null
  hours_until_due: number | null
}
export interface HelpingList { helping_with: HelpingItem[]; total: number; stats: StatusCounts }

export interface Submission {
  id: number
  title: string
  subject: string
  description: string
  difficulty: string
  status: HelpStatus
  requester: Person | null
  helper: Person | null
  solution: { text: string | null; resources: Resource[]; submitted_at: string | null }
  feedback: { text: string | null; resources: Resource[]; given_at: string | null }
  assignment: { id: number; due_date: string; status: AssignmentStatus } | null
  created_at: string
  i_am_requester: boolean
  i_am_helper: boolean
}

export interface AssignmentHelper {
  id: number
  helper: Pick<Person, 'id' | 'name' | 'username' | 'avatar'>
  status: HelpStatus
  created_at: string | null
  submitted_at: string | null
  feedback_at: string | null
  has_solution: boolean
  has_feedback: boolean
  is_marked_helpful: boolean
  reaction_type: string | null
  response_time_seconds: number | null
}
export interface AssignmentHelpers {
  assignment: { id: number; title: string; subject: string; difficulty: string; due_date: string | null; status: AssignmentStatus; is_shared_for_help: boolean }
  helpers: AssignmentHelper[]
  total_helpers: number
}

export interface HomeworkStats {
  my_assignments: { total: number; not_started: number; in_progress: number; completed: number; shared_for_help: number; overdue: number }
  help_received: StatusCounts & { total: number }
  help_given: StatusCounts & { total: number }
  subjects: { my_subjects: string[]; helping_with: string[] }
}

export interface HomeworkCharts {
  daily_activity: { day: string; helps_given: number; assignments_created: number }[]
  subject_completion: { subject: string; total: number; completed: number; rate: number }[]
  reactions_received: { reaction: string; count: number }[]
  response_time: { average: string; fastest: string; total_timed: number } | null
}

export interface HelpStreak {
  current_streak: number
  longest_streak: number
  last_updated: string | null
  streak_at_risk: boolean
  helped_today: boolean
}

export interface Champion {
  user: { id: number; name: string; avatar: string | null; username: string | null }
  subject: string | null
  help_count: number
  is_you: boolean
}
export interface Champions {
  champions: { subject_champions: Champion[]; most_helpful: Champion | null; fastest_helper: Champion | null }
  week_start: string
  week_end: string
  your_progress: { total_helps: number; by_subject: Record<string, number> }
}

export type AssignmentQuickAction = 'mark_complete' | 'start_working' | 'share_for_help' | 'unshare'

export interface AssignmentInput {
  title: string
  subject: string
  description: string
  due_date: string
  difficulty: Difficulty
  estimated_hours: number | null
  share_for_help?: boolean
}

export interface FeedbackInput {
  feedback_text: string
  reaction_type?: Reaction
  rating?: number
  mark_complete: boolean
}

// ---- activity ----
export interface ActivityItem {
  id: number
  type: string
  user: { id: number; name: string; avatar: string | null; is_online: boolean }
  data: Record<string, unknown> | null
  created_at: string
  time_ago: string
}

/** Global pulse rows are anonymised: no name, only subject/department. `user_id` and `name` appear for sign-ups. */
export interface PulseItem {
  id: number
  type: string
  subject?: string | null
  department?: string | null
  name?: string
  user_id?: number
  data?: Record<string, unknown> | null
  created_at: string
  time_ago: string
}
