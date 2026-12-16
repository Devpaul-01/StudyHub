/** Fixed paths the auth guards redirect to. The auth feature owns the pages behind them. */
export const AUTH_PATHS = {
  login: '/login',
  completeRegistration: '/complete-registration',
  /** Where a signed-in user lands when they have no `?next=`. */
  home: '/',
} as const
