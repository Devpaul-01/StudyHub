import { registrationRedirect } from './legacy-paths'

describe('registrationRedirect', () => {
  it('maps the legacy complete-registration path and keeps the email', () => {
    expect(registrationRedirect('/student/complete-registration?email=a%40b.edu')).toBe('/complete-registration?email=a%40b.edu')
    expect(registrationRedirect('/student/complete-registration')).toBe('/complete-registration')
  })
  it('ignores every other server path, including the normal post-login one', () => {
    expect(registrationRedirect('/student/profile/homepage')).toBeUndefined()
    expect(registrationRedirect(undefined)).toBeUndefined()
  })
  it('never follows another origin', () => {
    expect(registrationRedirect('https://evil.example/student/complete-registration?email=a%40b.edu')).toBeUndefined()
    expect(registrationRedirect('//evil.example/student/complete-registration')).toBeUndefined()
  })
})
