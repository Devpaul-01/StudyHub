/** The people created by `scripts/seed_e2e.py`. */
export const PASSWORD = 'E2e-pass-123!'

export const USERS = {
  alice: { username: 'alice_codes', name: 'Alice Johnson', state: 'e2e/.auth/alice.json' },
  bob: { username: 'bob_math', name: 'Bob Smith', state: 'e2e/.auth/bob.json' },
  carol: { username: 'carol_chem', name: 'Carol Davis', state: 'e2e/.auth/carol.json' },
  dana: { username: 'dana_admin', name: 'Dana Admin', state: 'e2e/.auth/dana.json' },
} as const

export type UserKey = keyof typeof USERS
