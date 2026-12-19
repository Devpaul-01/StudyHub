import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useSessionStore } from '@/core/auth/session-store'
import * as a from '../api'
import { settingsKeys } from '../api'
import type { AcademicInfo, StudySchedule, Visibility } from '../types'

export const useMyProfile = () => useQuery({ queryKey: settingsKeys.detail('me'), queryFn: ({ signal }) => a.getMyProfile(signal) })
export const useAcademicInfo = () => useQuery({ queryKey: settingsKeys.detail('academic'), queryFn: ({ signal }) => a.getAcademicInfo(signal) })
export const useSchedule = () => useQuery({ queryKey: settingsKeys.detail('schedule'), queryFn: ({ signal }) => a.getSchedule(signal), select: (d) => d.study_schedule })
export const useVisibility = () => useQuery({ queryKey: settingsKeys.detail('visibility'), queryFn: ({ signal }) => a.getVisibility(signal) })
export const usePopularSkills = () => useQuery({ queryKey: settingsKeys.detail('popular-skills'), queryFn: ({ signal }) => a.getPopularSkills(signal), select: (d) => d.skills, staleTime: 5 * 60_000 })

/** Anything that changes how the profile reads must refresh the public page and the cached own-profile data. */
function useRefreshProfile() {
  const qc = useQueryClient()
  return () => qc.invalidateQueries({ queryKey: settingsKeys.all })
}

export function useUpdateProfile() {
  const patchUser = useSessionStore((s) => s.patchUser)
  const refresh = useRefreshProfile()
  return useMutation({
    mutationFn: a.updateProfile,
    meta: { successMessage: 'Profile saved' },
    onSuccess: async (_d, vars) => {
      patchUser({ ...(vars.name !== undefined && { name: vars.name }), ...(vars.bio !== undefined && { bio: vars.bio }) })
      await refresh()
    },
  })
}

export function useUploadAvatar() {
  const patchUser = useSessionStore((s) => s.patchUser)
  const refresh = useRefreshProfile()
  return useMutation({
    mutationFn: ({ file, onProgress, signal }: { file: File; onProgress: (f: number) => void; signal: AbortSignal }) => a.uploadAvatar(file, onProgress, signal),
    meta: { successMessage: 'Profile picture updated' },
    onSuccess: async (d) => {
      patchUser({ avatar: d.avatar_url })
      await refresh()
    },
  })
}

export function useRemoveAvatar() {
  const patchUser = useSessionStore((s) => s.patchUser)
  const refresh = useRefreshProfile()
  return useMutation({
    mutationFn: a.removeAvatar,
    meta: { successMessage: 'Profile picture removed' },
    onSuccess: async () => {
      patchUser({ avatar: null })
      await refresh()
    },
  })
}

export function useUpdateAcademicInfo() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (body: Partial<AcademicInfo>) => a.updateAcademicInfo(body),
    meta: { successMessage: 'Academic info saved' },
    onSuccess: () => qc.invalidateQueries({ queryKey: settingsKeys.detail('academic') }),
  })
}

/** Skills and goals are edited one item at a time; the server answers with the new full list. */
export function useSkillMutations() {
  const refresh = useRefreshProfile()
  const onSuccess = () => refresh()
  return {
    addSkill: useMutation({ mutationFn: a.addSkill, onSuccess }),
    removeSkill: useMutation({ mutationFn: a.removeSkill, onSuccess }),
    addGoal: useMutation({ mutationFn: a.addGoal, onSuccess }),
    removeGoal: useMutation({ mutationFn: a.removeGoal, onSuccess }),
  }
}

export function useSaveSchedule() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (s: StudySchedule) => a.saveSchedule(s),
    meta: { successMessage: 'Study schedule saved' },
    onSuccess: () => qc.invalidateQueries({ queryKey: settingsKeys.detail('schedule') }),
  })
}

/** Optimistic: a switch must flip immediately and snap back if the server refuses. */
export function useSaveVisibility() {
  const qc = useQueryClient()
  const key = settingsKeys.detail('visibility')
  return useMutation({
    mutationFn: (patch: Partial<Visibility>) => a.saveVisibility(patch),
    onMutate: async (patch) => {
      await qc.cancelQueries({ queryKey: key })
      const previous = qc.getQueryData<Visibility>(key)
      qc.setQueryData<Visibility>(key, (old) => (old ? { ...old, ...patch } : old))
      return { previous }
    },
    onError: (_e, _v, ctx) => qc.setQueryData(key, ctx?.previous),
    onSettled: () => qc.invalidateQueries({ queryKey: settingsKeys.all }),
  })
}

export function useSaveConnectionSound() {
  const qc = useQueryClient()
  const key = settingsKeys.detail('me')
  return useMutation({
    mutationFn: (enabled: boolean) => a.saveConnectionSound(enabled),
    onMutate: async (enabled) => {
      await qc.cancelQueries({ queryKey: key })
      const previous = qc.getQueryData<{ connection_settings: { enable_sound: boolean } }>(key)
      qc.setQueryData<{ connection_settings: { enable_sound: boolean } } | undefined>(key, (old) => (old ? { ...old, connection_settings: { enable_sound: enabled } } : old))
      return { previous }
    },
    onError: (_e, _v, ctx) => qc.setQueryData(key, ctx?.previous),
    onSettled: () => qc.invalidateQueries({ queryKey: key }),
  })
}

