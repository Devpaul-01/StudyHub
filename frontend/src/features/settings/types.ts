/** Checked against `routes/student/profile.py` on a running backend. */
export const CLASS_LEVELS = ['100 Level', '200 Level', '300 Level', '400 Level', '500 Level'] as const
export const LEARNING_STYLES = ['visual', 'auditory', 'kinesthetic', 'reading'] as const
export const STUDY_PREFERENCES = ['group-study', 'morning-study', 'explaining-concepts', 'practical-projects'] as const
export const STUDY_DAYS = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'] as const
export const STUDY_SLOTS = ['morning', 'afternoon', 'evening'] as const

export type StudyDay = (typeof STUDY_DAYS)[number]
export type StudySlot = (typeof STUDY_SLOTS)[number]

export const LIMITS = { name: { min: 3, max: 100 }, bio: 500, department: 100, subjects: 30, subject: 100, skills: 10, skill: 50, goals: 5, goal: 100 } as const

export interface MyProfile {
  id: number
  name: string
  username: string
  bio: string | null
  avatar: string | null
  department: string | null
  class_level: string | null
  skills: string[]
  learning_goals: string[]
  connection_settings: { enable_sound: boolean }
}

export interface AcademicInfo {
  subjects: string[]
  strong_subjects: string[]
  help_subjects: string[]
  learning_style: string | null
  study_preferences: string[]
}

export type StudySchedule = Record<StudyDay, StudySlot[]>

export interface Visibility {
  set_profile_private: boolean
  show_active_status: boolean
  show_in_activity_feed: boolean
  show_connections_in_activity_feed: boolean
}

export interface PopularSkills {
  skills: string[]
}
