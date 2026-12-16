export type UserRole = 'student' | 'admin' | 'moderator' | 'system'

/** Registration state machine on the backend (`User.status`). Only `approved` may use the product. */
export type UserStatus = 'approved' | 'pending_onboarding' | 'pending_verification' | 'pending_username' | 'suspended' | (string & {})

/** The record returned by `GET /student/users/me`. */
export interface CurrentUser {
  id: number
  name: string
  username: string | null
  email: string
  email_verified: boolean
  role: UserRole
  status: UserStatus
  avatar?: string | null
  bio?: string
  reputation: number
  reputation_level: string
  login_streak: number
  total_posts: number
  total_helpful: number
  in_study_session: boolean
  joined_at: string
  last_active: string
}

export interface LoginInput {
  username_or_email: string
  password: string
}

export interface LoginResult {
  user: Pick<CurrentUser, 'id' | 'name' | 'username' | 'email'>
  /** A legacy server-rendered path (e.g. `/student/complete-registration?email=…`). Map it, don't follow it. */
  redirect?: string
  login_streak?: number
}

export type SessionStatus =
  | 'initializing' // first load: we have not asked the server yet
  | 'authenticated'
  | 'unauthenticated' // never signed in, or signed out
  | 'expired' // had a session and lost it (refresh failed)
  | 'unavailable' // the server could not be reached to check; retry instead of signing out
