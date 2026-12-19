import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse } from 'msw'
import { describe, expect, it } from 'vitest'
import { useSessionStore } from '@/core/auth/session-store'
import { API, server } from '@/test/server'
import { makeUser, renderWithProviders } from '@/test/render'
import { SettingsPage } from './settings'

const me = {
  id: 1, name: 'Alice Codes', username: 'alice_codes', bio: 'Hi', avatar: null, department: 'CS', class_level: '300L',
  skills: ['Python'], learning_goals: ['Pass Calc II'], connection_settings: { enable_sound: true },
}
const ok = (data: unknown) => HttpResponse.json({ status: 'success', data })

function renderSettings(section?: string) {
  return renderWithProviders(<SettingsPage />, { route: `/settings${section ? `?section=${section}` : ''}`, path: '/settings', user: makeUser({ name: 'Alice Codes', username: 'alice_codes' }) })
}

describe('SettingsPage: profile', () => {
  it('sends only the fields that changed and updates the signed-in user', async () => {
    let body: unknown
    server.use(
      http.get(`${API}/student/profile/me/data`, () => ok(me)),
      http.patch(`${API}/student/profile/update`, async ({ request }) => {
        body = await request.json()
        return ok({ changes: ['name'] })
      }),
    )
    renderSettings()

    const name = await screen.findByLabelText(/^name/i)
    await userEvent.clear(name)
    await userEvent.type(name, 'Alice Coder')
    await userEvent.click(screen.getByRole('button', { name: 'Save changes' }))

    await waitFor(() => expect(body).toEqual({ name: 'Alice Coder' }))
    await waitFor(() => expect(useSessionStore.getState().user?.name).toBe('Alice Coder'))
  })

  it('validates before sending', async () => {
    let called = false
    server.use(http.get(`${API}/student/profile/me/data`, () => ok(me)), http.patch(`${API}/student/profile/update`, () => ((called = true), ok({}))))
    renderSettings()

    const name = await screen.findByLabelText(/^name/i)
    await userEvent.clear(name)
    await userEvent.type(name, 'Al')
    await userEvent.click(screen.getByRole('button', { name: 'Save changes' }))

    expect(await screen.findByText('Name must be at least 3 characters')).toBeInTheDocument()
    expect(called).toBe(false)
  })

  it('keeps Save disabled until something changes', async () => {
    server.use(http.get(`${API}/student/profile/me/data`, () => ok(me)))
    renderSettings()
    await screen.findByLabelText(/^name/i)
    expect(screen.getByRole('button', { name: 'Save changes' })).toBeDisabled()
  })

  it('shows a server field error on the field', async () => {
    server.use(
      http.get(`${API}/student/profile/me/data`, () => ok(me)),
      http.patch(`${API}/student/profile/update`, () => HttpResponse.json({ status: 'error', message: 'Name contains disallowed words' }, { status: 400 })),
    )
    renderSettings()
    const name = await screen.findByLabelText(/^name/i)
    await userEvent.type(name, 'x')
    await userEvent.click(screen.getByRole('button', { name: 'Save changes' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Name contains disallowed words')
  })
})

describe('SettingsPage: tabs', () => {
  it('opens the section named in the URL and falls back to profile', async () => {
    server.use(http.get(`${API}/student/profile/visibility-settings`, () => ok({ set_profile_private: false, show_active_status: true, show_in_activity_feed: true, show_connections_in_activity_feed: true })))
    renderSettings('privacy')
    expect(await screen.findByRole('switch', { name: 'Private profile' })).toBeInTheDocument()
  })

  it('ignores an unknown section', async () => {
    server.use(http.get(`${API}/student/profile/me/data`, () => ok(me)))
    renderSettings('billing')
    expect(await screen.findByLabelText(/^name/i)).toBeInTheDocument()
  })
})

describe('SettingsPage: privacy', () => {
  const vis = { set_profile_private: false, show_active_status: true, show_in_activity_feed: true, show_connections_in_activity_feed: true }

  it('flips a switch immediately and saves only that setting', async () => {
    let body: unknown
    server.use(
      http.get(`${API}/student/profile/visibility-settings`, () => ok(vis)),
      http.post(`${API}/student/profile/visibility-settings`, async ({ request }) => {
        body = await request.json()
        return ok({})
      }),
    )
    renderSettings('privacy')

    const sw = await screen.findByRole('switch', { name: 'Private profile' })
    expect(sw).toHaveAttribute('aria-checked', 'false')
    await userEvent.click(sw)
    await waitFor(() => expect(body).toEqual({ set_profile_private: true }))
  })

  it('snaps back when the server refuses', async () => {
    server.use(
      http.get(`${API}/student/profile/visibility-settings`, () => ok(vis)),
      http.post(`${API}/student/profile/visibility-settings`, () => HttpResponse.json({ status: 'error', message: 'nope' }, { status: 500 })),
    )
    renderSettings('privacy')

    const sw = await screen.findByRole('switch', { name: 'Private profile' })
    await userEvent.click(sw)
    await waitFor(() => expect(screen.getByRole('switch', { name: 'Private profile' })).toHaveAttribute('aria-checked', 'false'))
  })
})

describe('SettingsPage: connections', () => {
  it('shows the stored sound setting and saves a change', async () => {
    let body: unknown
    server.use(
      http.get(`${API}/student/profile/me/data`, () => ok({ ...me, connection_settings: { enable_sound: false } })),
      http.post(`${API}/student/connections/settings`, async ({ request }) => {
        body = await request.json()
        return ok({})
      }),
    )
    renderSettings('connections')

    const sw = await screen.findByRole('switch', { name: /play a sound/i })
    expect(sw).toHaveAttribute('aria-checked', 'false')
    await userEvent.click(sw)
    await waitFor(() => expect(body).toEqual({ enable_sound: true }))
  })
})

describe('SettingsPage: skills', () => {
  it('adds a skill and removes one, using the server list', async () => {
    const calls: string[] = []
    let skills = ['Python']
    server.use(
      http.get(`${API}/student/profile/me/data`, () => ok({ ...me, skills })),
      http.get(`${API}/student/skills/popular`, () => ok({ skills: ['Python', 'Linear algebra'] })),
      http.post(`${API}/student/profile/skills`, async ({ request }) => {
        const { skill } = (await request.json()) as { skill: string }
        calls.push(`add ${skill}`)
        skills = [...skills, skill]
        return ok({ skills })
      }),
      http.delete(`${API}/student/profile/skills`, async ({ request }) => {
        const { skill } = (await request.json()) as { skill: string }
        calls.push(`remove ${skill}`)
        skills = skills.filter((s) => s !== skill)
        return ok({ skills })
      }),
    )
    renderSettings('skills')

    await userEvent.click(await screen.findByRole('button', { name: 'Linear algebra' }))
    expect(await screen.findByRole('button', { name: 'Remove Linear algebra' })).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Remove Python' }))
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Remove Python' })).not.toBeInTheDocument())
    expect(calls).toEqual(['add Linear algebra', 'remove Python'])
  })
})

describe('SettingsPage: avatar', () => {
  const pick = (file: File) => userEvent.upload(screen.getByLabelText('Choose a profile picture'), file, { applyAccept: false })

  it('rejects a non-image before uploading', async () => {
    server.use(http.get(`${API}/student/profile/me/data`, () => ok(me)))
    renderSettings('avatar')
    await screen.findByRole('button', { name: /upload picture/i })
    await pick(new File(['x'], 'notes.pdf', { type: 'application/pdf' }))
    expect(await screen.findByRole('alert')).toHaveTextContent(/JPG, PNG, GIF or WebP/)
  })

  it('uploads as multipart under the field the server reads and updates the header avatar', async () => {
    let field: string | null = null
    server.use(
      http.get(`${API}/student/profile/me/data`, () => ok(me)),
      http.post(`${API}/student/profile/avatar/upload`, async ({ request }) => {
        const form = await request.formData()
        field = form.has('avatar') ? 'avatar' : null
        return ok({ avatar_url: 'https://cdn.example/a.png' })
      }),
    )
    renderSettings('avatar')
    await screen.findByRole('button', { name: /upload picture/i })
    await pick(new File(['img'], 'me.png', { type: 'image/png' }))
    await waitFor(() => expect(useSessionStore.getState().user?.avatar).toBe('https://cdn.example/a.png'))
    expect(field).toBe('avatar')
  })

  it('confirms before removing the picture', async () => {
    let removed = false
    server.use(
      http.get(`${API}/student/profile/me/data`, () => ok({ ...me, avatar: 'https://cdn.example/a.png' })),
      http.delete(`${API}/student/profile/avatar`, () => ((removed = true), ok({}))),
    )
    renderSettings('avatar')
    await userEvent.click(await screen.findByRole('button', { name: /remove/i }))
    expect(removed).toBe(false)
    const dialog = await screen.findByRole('alertdialog')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Remove' }))
    await waitFor(() => expect(removed).toBe(true))
  })
})

describe('SettingsPage: schedule and academic', () => {
  it('saves the whole schedule after toggling a slot', async () => {
    let body: Record<string, string[]> | undefined
    const empty = { monday: [], tuesday: [], wednesday: [], thursday: [], friday: [], saturday: [], sunday: [] }
    server.use(
      http.get(`${API}/student/profile/study-schedule`, () => ok({ study_schedule: empty })),
      http.post(`${API}/student/profile/study-schedule`, async ({ request }) => {
        body = (await request.json()) as Record<string, string[]>
        return ok({ study_schedule: body })
      }),
    )
    renderSettings('schedule')
    await userEvent.click(await screen.findByRole('checkbox', { name: 'Monday morning' }))
    await userEvent.click(screen.getByRole('button', { name: 'Save schedule' }))
    await waitFor(() => expect(body?.monday).toEqual(['morning']))
    expect(body?.tuesday).toEqual([])
  })

  it('saves academic info with the edited lists', async () => {
    let body: unknown
    server.use(
      http.get(`${API}/student/profile/academic-info`, () => ok({ class_level: '300L', department: 'CS', subjects: ['Algebra'], strong_subjects: [], help_subjects: [], learning_style: null, study_preferences: [] })),
      http.put(`${API}/student/profile/academic-info`, async ({ request }) => ((body = await request.json()), ok({ changes: [] }))),
    )
    renderSettings('academic')
    const input = await screen.findByLabelText(/subjects I want help with/i)
    await userEvent.type(input, 'Thermodynamics{Enter}')
    await userEvent.click(screen.getByRole('checkbox', { name: 'Group study' }))
    await userEvent.click(screen.getByRole('button', { name: 'Save changes' }))
    await waitFor(() => expect(body).toMatchObject({ help_subjects: ['Thermodynamics'], study_preferences: ['group-study'], learning_style: null, subjects: ['Algebra'] }))
  })
})
