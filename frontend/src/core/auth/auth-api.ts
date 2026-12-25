import { api } from '@/core/api'
import type { CurrentUser, LoginInput, LoginResult } from './types'

/**
 * Raw calls to the auth endpoints. They opt out of the silent refresh (`skipAuthRefresh`) because
 * a 401 here means something different from a 401 on a product call.
 * Components should use `useAuth()` instead of importing these.
 */
export const authApi = {
  async login(input: LoginInput) {
    return api.post<LoginResult>('/student/login', input, { skipAuthRefresh: true })
  },
  async me(signal?: AbortSignal) {
    const data = await api.get<{ user: CurrentUser }>('/student/users/me', { signal })
    return data.user
  },
  /** `pushDeviceId` switches off push for this browser only; without it the server switches off every device. */
  async logout(pushDeviceId?: number | null) {
    await api.post('/student/logout', pushDeviceId ? { push_device_id: pushDeviceId } : {}, { skipAuthRefresh: true })
  },
  async refresh() {
    await api.post('/student/refresh-token', undefined, { skipAuthRefresh: true })
  },
}
