import { expect, test as setup } from '@playwright/test'
import { PASSWORD, USERS, type UserKey } from './support/users'

// Sign in once per person through the API and keep the cookies, so the other tests start signed in.
for (const key of Object.keys(USERS) as UserKey[]) {
  setup(`sign in ${key}`, async ({ request }) => {
    const res = await request.post('/api/student/login', { data: { username_or_email: USERS[key].username, password: PASSWORD } })
    expect(res.ok(), await res.text()).toBe(true)
    await request.storageState({ path: USERS[key].state })
  })
}
