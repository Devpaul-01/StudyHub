import { api } from '@/core/api'

/**
 * The pre-session endpoints (register … complete-registration). They answer with a `message` the
 * user should read as written, so the ones that do use `api.raw`. `skipAuthRefresh`: a 401 here
 * means "not allowed", never "your session expired".
 */
const quiet = { skipAuthRefresh: true } as const

export interface MessageBody {
  message: string
}

export interface VerifyEmailResult {
  email: string
  already_verified?: boolean
  /** Legacy server path (`/student/onboard/<email>`); never followed. */
  redirect_url?: string
}

export interface ResetTokenResult {
  email: string
  token: string
}

export const authFlowApi = {
  /** Drops the Google sign-in proof held by the server session (the "cancel" of the Google path). */
  clearSession: () => api.post<unknown>('/student/clear-session', undefined, quiet),
  register: (input: { full_name: string; email: string }) => api.raw.post<MessageBody>('/student/register', input, quiet),
  resendVerification: (email: string) => api.raw.post<MessageBody>('/student/resend-verification', { email }, quiet),
  verifyEmail: (token: string) => api.post<VerifyEmailResult>(`/student/verify-email/${encodeURIComponent(token)}`, undefined, quiet),
  /** "Forgot password". The backend calls the field `data` and answers identically for unknown accounts. */
  requestReset: (emailOrUsername: string) => api.raw.post<MessageBody>('/student/validate-user', { data: emailOrUsername }, quiet),
  /** Read-only: previewing a reset link does not spend it. */
  peekReset: (token: string, signal?: AbortSignal) => api.post<ResetTokenResult>(`/student/verify-reset/${encodeURIComponent(token)}`, undefined, { ...quiet, signal }),
  setPassword: (input: { token: string; password: string; confirm_password: string }) => api.raw.post<MessageBody>('/student/set-password', input, quiet),
  checkUsername: (username: string, signal?: AbortSignal) => api.post<{ available: boolean }>('/student/check-username', { username }, { ...quiet, signal }),
  completeRegistration: (input: { email: string; username: string; password: string; confirm_password: string }) =>
    api.post<{ username: string }>('/student/complete-registration', input, quiet),
  /** Top-level `{status, email, name}` (not under `data`). `email` is null when there is no fresh Google proof. */
  googleTempInfo: (signal?: AbortSignal) => api.raw.get<{ email: string | null; name: string | null }>('/student/google_temp_info', { signal }),
}

// --- onboarding (signed in) --------------------------------------------------------------

export interface OnboardingAnswers {
  department: string
  class_level: string
  subjects: string[]
  help_subjects: string[]
  strong_subjects: string[]
  learning_style: string
  study_preferences: string[]
  session_length: string
  /** Weekday name to the times of day, e.g. `{ Monday: ['morning'] }`. */
  study_schedule?: Record<string, string[]>
}

export interface SuggestedPerson {
  user: {
    id: number
    username: string | null
    name: string
    avatar: string | null
    reputation?: number
    reputation_level?: string | null
    department: string | null
    class_level: string | null
  }
  /** `null` when nobody matched and the server fell back to active members. */
  match_score: number | null
  reasons: string[]
}

export interface ConnectResult {
  sent: number[]
  accepted: number[]
  skipped: { id: number; reason: string }[]
}

export const onboardingApi = {
  saveAnswers: (email: string, answers: OnboardingAnswers) => api.post<unknown>(`/student/onboard/${encodeURIComponent(email)}`, answers),
  suggestions: (signal?: AbortSignal) => api.get<{ matches?: SuggestedPerson[] }>('/student/connections/onboarding/suggestions', { signal }),
  connect: (userId: number) => api.post<ConnectResult>(`/student/connections/onboarding/connect/${userId}`),
  connectAll: (ids: number[]) => api.post<ConnectResult & { requested_count: number }>('/student/connections/onboarding/connect-all', { ids }),
}
