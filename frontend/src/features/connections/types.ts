/** How the signed-in user relates to another user. */
export type ConnectionState = 'none' | 'pending_sent' | 'pending_received' | 'connected' | 'blocked' | 'self'

/** One entry of POST /student/connections/status. `request_id` comes with the pending states. */
export interface UserRelationship {
  state: ConnectionState
  request_id?: number
}

/** The few user fields every connection list returns (routes/student/connections/crud.py). */
export interface ConnectionUser {
  id: number
  username: string
  name: string
  avatar: string | null
  bio?: string | null
  department?: string | null
  class_level?: string | null
  reputation?: number
  reputation_level?: string | null
  is_online?: boolean
  last_active?: string | null
}

/** Subjects and study style shown on cards (subset of the onboarding details). */
export interface OnboardingPreview {
  subjects?: string[]
  strong_subjects?: string[]
  help_subjects?: string[]
  learning_style?: string | null
  study_style?: string | null
}

/** GET /student/connections/list item. */
export interface ConnectionRow {
  /** The connection's id (not the user's). */
  id: number
  user: ConnectionUser
  onboarding_details?: OnboardingPreview
  connected_at?: string | null
  health_score?: number
  suggestion?: string
  shared_threads?: number
}

/** GET /student/connections/requests/received and /sent item. */
export interface RequestRow {
  request_id: number
  user: ConnectionUser
  onboarding_details?: OnboardingPreview
  message?: string | null
  requested_at?: string
  time_ago?: string
  mutuals_count?: number
}

/** GET /student/connections/available-now item. */
export interface AvailableEntry {
  user: ConnectionUser
  onboarding_details?: OnboardingPreview
  availability: { is_online: boolean; can_help_with_subject: boolean; schedule_available: boolean; score: number }
}

/** GET /student/connections/mutual/<user_id> */
export interface Mutuals {
  mutual_connections: { id: number | null; user: ConnectionUser }[]
  count: number
}

/** GET /student/threads/help/suggestions item: someone who wants help with a subject you are strong in. */
export interface CanHelpEntry {
  user: ConnectionUser
  match_details: { can_help_with: string[]; has_pending_request: boolean }
}

/** GET /student/connections/blocked/list item. */
export type BlockedUser = ConnectionUser

/** Top-level body of the list routes: `data` plus the cursor extras. */
export interface ListBody<TItem> {
  data?: TItem[]
  total?: number
  has_more?: boolean
  next_cursor?: string | null
}

/** POST /student/connections/request/<user_id>. `connection_status` is the server's resolution. */
export interface SendRequestResult {
  connection_id?: number | null
  is_instant?: boolean
  connection_status?: string
}

/** GET /student/connections/suggestions: `data.study_partners` and `data.mentors`. */
export interface SuggestionEntry {
  category: 'study_partner' | 'mentor'
  user: ConnectionUser
  onboarding_details?: OnboardingPreview
  mutuals_count: number
  match_score: number
  reasons: string[]
}

export interface Suggestions {
  study_partners: SuggestionEntry[]
  mentors: SuggestionEntry[]
  total: number
}

export type HelpStatus = 'active' | 'expired' | 'resolved' | 'closed' | (string & {})

/** GET /student/connections/help/<id>. */
export interface HelpRequest {
  id: number
  subject: string
  message: string | null
  status: HelpStatus
  expires_at: string | null
  is_requester: boolean
  requester: { id: number; name: string; username: string; avatar: string | null } | null
  total_volunteers: number
  has_volunteered: boolean
}

export interface Volunteer {
  user_id: number
  name: string
  username: string
  avatar: string | null
  volunteered_at: string | null
}

/** GET /student/connections/help/<id>/volunteers (requester only). */
export interface HelpVolunteers {
  help_request_id: number
  subject: string
  status: HelpStatus
  volunteers: Volunteer[]
  total_volunteers: number
  expires_at: string | null
}

/** POST /student/connections/help/broadcast. */
export interface BroadcastResult {
  help_request_id: number
  notified_count: number
  expires_at: string
  message?: string
}

/** POST /student/connections/help/find: one suggested helper. */
export interface HelperMatch {
  user: ConnectionUser
  expertise_score: number
  expertise_level: number
  reason: string
}

export interface FindHelpResult {
  helpers: HelperMatch[]
  subject: string
  total: number
}

/** Socket `help_volunteer_joined` payload. */
export interface HelpVolunteerJoined {
  help_request_id: number
  volunteer: { user_id: number; name: string; username: string; avatar: string | null }
  total_volunteers: number
}
