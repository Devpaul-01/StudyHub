import { api } from '@/core/api'
import { createQueryKeys } from '@/core/query/keys'
import type { AcademicInfo, MyProfile, PopularSkills, StudySchedule, Visibility } from './types'

/** Same `profile` scope as the profile feature, so invalidating `['profile', 'detail']` refreshes public pages too. */
export const settingsKeys = createQueryKeys('profile')

export const getMyProfile = (signal?: AbortSignal) => api.get<MyProfile>('/student/profile/me/data', { signal })
export const updateProfile = (body: Partial<{ name: string; bio: string; department: string; class_level: string }>) =>
  api.patch<{ changes: string[] }>('/student/profile/update', body)

export const uploadAvatar = (file: File, onProgress: (fraction: number) => void, signal: AbortSignal) => {
  const form = new FormData()
  form.append('avatar', file)
  return api.upload<{ avatar_url: string }>('/student/profile/avatar/upload', form, { onProgress, signal })
}
export const removeAvatar = () => api.delete<void>('/student/profile/avatar')

export const getAcademicInfo = (signal?: AbortSignal) => api.get<AcademicInfo & { class_level: string | null; department: string | null }>('/student/profile/academic-info', { signal })
export const updateAcademicInfo = (body: Partial<AcademicInfo>) => api.put<{ changes: string[] }>('/student/profile/academic-info', body)

export const addSkill = (skill: string) => api.post<{ skills: string[] }>('/student/profile/skills', { skill })
export const removeSkill = (skill: string) => api.delete<{ skills: string[] }>('/student/profile/skills', { body: { skill } })
export const addGoal = (goal: string) => api.post<{ learning_goals: string[] }>('/student/profile/learning-goals', { goal })
export const removeGoal = (goal: string) => api.delete<{ learning_goals: string[] }>('/student/profile/learning-goals', { body: { goal } })
export const getPopularSkills = (signal?: AbortSignal) => api.get<PopularSkills>('/student/skills/popular', { signal })

export const getSchedule = (signal?: AbortSignal) => api.get<{ study_schedule: StudySchedule }>('/student/profile/study-schedule', { signal })
export const saveSchedule = (schedule: StudySchedule) => api.post<{ study_schedule: StudySchedule }>('/student/profile/study-schedule', schedule)

export const getVisibility = (signal?: AbortSignal) => api.get<Visibility>('/student/profile/visibility-settings', { signal })
export const saveVisibility = (patch: Partial<Visibility>) => api.post<void>('/student/profile/visibility-settings', patch)

export const saveConnectionSound = (enable_sound: boolean) => api.post<void>('/student/connections/settings', { enable_sound })
