import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse } from 'msw'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { renderWithProviders } from '@/test/render'
import { API, server } from '@/test/server'

const mockEnv = vi.hoisted(() => ({
  env: {
    VITE_FIREBASE_API_KEY: 'key', VITE_FIREBASE_AUTH_DOMAIN: '', VITE_FIREBASE_PROJECT_ID: 'proj', VITE_FIREBASE_STORAGE_BUCKET: '',
    VITE_FIREBASE_MESSAGING_SENDER_ID: '123', VITE_FIREBASE_APP_ID: 'app', VITE_FIREBASE_VAPID_KEY: 'vapid',
  },
}))
// Keep the real values (the API client needs them) and override only the Firebase ones.
vi.mock('@/core/config/env', async (importOriginal) => {
  const actual = (await importOriginal()) as { env: Record<string, unknown> }
  Object.assign(mockEnv.env, { ...actual.env, ...mockEnv.env })
  return { ...actual, env: mockEnv.env }
})

const sdk = vi.hoisted(() => ({ getToken: vi.fn(), deleteToken: vi.fn() }))
vi.mock('./firebase-sdk', () => ({ SDK_VERSION: 'test', loadMessaging: vi.fn(async () => sdk) }))

import { PushPrompt } from './components/push-prompt'
import { PushSettings } from './components/push-settings'
import { buildPushConfig, describeThisDevice, serviceWorkerUrl } from './push'

const FULL = { ...mockEnv.env }

describe('buildPushConfig', () => {
  it('builds the config when every required value is present', () => {
    expect(buildPushConfig(FULL as never)).toEqual({ firebase: { apiKey: 'key', projectId: 'proj', messagingSenderId: '123', appId: 'app' }, vapidKey: 'vapid' })
  })

  it('includes the optional values only when set', () => {
    const c = buildPushConfig({ ...FULL, VITE_FIREBASE_AUTH_DOMAIN: 'x.firebaseapp.com' } as never)
    expect(c?.firebase.authDomain).toBe('x.firebaseapp.com')
    expect(c?.firebase).not.toHaveProperty('storageBucket')
  })

  it.each(['VITE_FIREBASE_API_KEY', 'VITE_FIREBASE_PROJECT_ID', 'VITE_FIREBASE_MESSAGING_SENDER_ID', 'VITE_FIREBASE_APP_ID', 'VITE_FIREBASE_VAPID_KEY'])('is off when %s is missing', (key) => {
    expect(buildPushConfig({ ...FULL, [key]: '' } as never)).toBeNull()
  })

  it('puts the config in the service worker URL', () => {
    const url = serviceWorkerUrl(buildPushConfig(FULL as never)!)
    expect(url).toBe('/firebase-messaging-sw.js?apiKey=key&projectId=proj&messagingSenderId=123&appId=app')
  })
})

describe('describeThisDevice', () => {
  it.each([
    ['Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120.0 Safari/537.36', 'Chrome on Windows'],
    ['Mozilla/5.0 (Windows NT 10.0) AppleWebKit/537.36 Chrome/120.0 Safari/537.36 Edg/120.0', 'Edge on Windows'],
    ['Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/120.0 Mobile Safari/537.36', 'Chrome on Android'],
    ['Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0) Gecko/20100101 Firefox/121.0', 'Firefox on macOS'],
    ['Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Version/17.0 Mobile Safari/604.1', 'Safari on iOS'],
    ['', 'Browser'],
  ])('names %s', (ua, expected) => {
    expect(describeThisDevice(ua)).toBe(expected)
  })
})

describe('PushSettings', () => {
  const register = vi.fn()
  const requestPermission = vi.fn()
  let permission: NotificationPermission

  beforeEach(() => {
    localStorage.clear()
    permission = 'default'
    Object.assign(mockEnv.env, FULL)
    register.mockReset().mockResolvedValue({})
    requestPermission.mockReset().mockResolvedValue('granted')
    sdk.getToken.mockReset().mockResolvedValue('token-1')
    sdk.deleteToken.mockReset().mockResolvedValue(true)
    class FakeNotification {
      static get permission() { return permission }
      static requestPermission = requestPermission
    }
    vi.stubGlobal('Notification', FakeNotification)
    vi.stubGlobal('PushManager', class {})
    Object.defineProperty(navigator, 'serviceWorker', { configurable: true, value: { register, ready: Promise.resolve({ scope: '/' }) } })
  })
  afterEach(() => {
    vi.unstubAllGlobals()
    // @ts-expect-error restore jsdom's lack of serviceWorker
    delete navigator.serviceWorker
  })

  const saved: unknown[] = []
  const serve = (status = 200) => {
    saved.length = 0
    server.use(
      http.get(`${API}/student/profile/fcm-tokens`, () => HttpResponse.json({ status: 'success', data: { devices: [{ id: 5, device_label: 'Chrome on Linux', created_at: null, last_used_at: null }] } })),
      http.post(`${API}/student/profile/fcm-token`, async ({ request }) => {
        saved.push(await request.json())
        return status === 200 ? HttpResponse.json({ status: 'success', data: { device_id: 5 } }) : HttpResponse.json({ status: 'error', message: 'no' }, { status })
      }),
    )
  }

  it('renders nothing when push is not configured', () => {
    mockEnv.env.VITE_FIREBASE_VAPID_KEY = ''
    const { container } = renderWithProviders(<PushSettings />)
    expect(container).toBeEmptyDOMElement()
  })

  it('explains when the browser cannot do push', () => {
    vi.stubGlobal('PushManager', undefined)
    delete (window as { PushManager?: unknown }).PushManager
    renderWithProviders(<PushSettings />)
    expect(screen.getByText(/can't receive push notifications/)).toBeInTheDocument()
    expect(screen.getByRole('switch', { name: 'Push notifications' })).toBeDisabled()
  })

  it('explains when notifications are blocked in the browser', () => {
    permission = 'denied'
    renderWithProviders(<PushSettings />)
    expect(screen.getByText(/blocked for this site/)).toBeInTheDocument()
    expect(screen.getByRole('switch', { name: 'Push notifications' })).toBeDisabled()
  })

  it('registers the worker, gets a token and saves it', async () => {
    serve()
    permission = 'default'
    requestPermission.mockImplementation(async () => ((permission = 'granted'), 'granted'))
    renderWithProviders(<PushSettings />, { user: undefined })

    await userEvent.click(screen.getByRole('switch', { name: 'Push notifications' }))

    await waitFor(() => expect(screen.getByRole('switch', { name: 'Push notifications' })).toBeChecked())
    expect(register).toHaveBeenCalledWith('/firebase-messaging-sw.js?apiKey=key&projectId=proj&messagingSenderId=123&appId=app')
    expect(sdk.getToken).toHaveBeenCalledWith(expect.objectContaining({ vapidKey: 'vapid' }))
    expect(saved).toEqual([{ token: 'token-1', device_label: expect.any(String) }])
    expect(localStorage.getItem('push-device:1')).toBe('5')
  })

  it('stays off when you decline the permission prompt', async () => {
    serve()
    requestPermission.mockResolvedValue('default')
    renderWithProviders(<PushSettings />)
    await userEvent.click(screen.getByRole('switch', { name: 'Push notifications' }))
    await waitFor(() => expect(requestPermission).toHaveBeenCalled())
    expect(screen.getByRole('switch', { name: 'Push notifications' })).not.toBeChecked()
    expect(saved).toEqual([])
  })

  it('stays off when Firebase gives no token', async () => {
    serve()
    sdk.getToken.mockRejectedValue(new Error('blocked'))
    permission = 'granted'
    renderWithProviders(<PushSettings />)
    await userEvent.click(screen.getByRole('switch', { name: 'Push notifications' }))
    await waitFor(() => expect(sdk.getToken).toHaveBeenCalled())
    expect(screen.getByRole('switch', { name: 'Push notifications' })).not.toBeChecked()
    expect(saved).toEqual([])
  })

  it('stays off when the server refuses the token', async () => {
    serve(500)
    permission = 'granted'
    renderWithProviders(<PushSettings />)
    await userEvent.click(screen.getByRole('switch', { name: 'Push notifications' }))
    await waitFor(() => expect(saved).toHaveLength(1))
    await waitFor(() => expect(screen.getByRole('switch', { name: 'Push notifications' })).not.toBeChecked())
  })

  it('turns push off for this device only', async () => {
    permission = 'granted'
    localStorage.setItem('push-device:1', '5')
    let removed = 0
    server.use(
      http.get(`${API}/student/profile/fcm-tokens`, () => HttpResponse.json({ status: 'success', data: { devices: [{ id: 5, device_label: 'This one', created_at: null, last_used_at: null }, { id: 6, device_label: 'Phone', created_at: null, last_used_at: null }] } })),
      http.delete(`${API}/student/profile/fcm-token/5`, () => (removed++, HttpResponse.json({ status: 'success' }))),
    )
    renderWithProviders(<PushSettings />)

    const toggle = await screen.findByRole('switch', { name: 'Push notifications' })
    await waitFor(() => expect(toggle).toBeChecked())
    await userEvent.click(toggle)

    await waitFor(() => expect(screen.getByRole('switch', { name: 'Push notifications' })).not.toBeChecked())
    expect(sdk.deleteToken).toHaveBeenCalled()
    expect(removed).toBe(1)
    expect(localStorage.getItem('push-device:1')).toBeNull()
  })

  it('shows push as off when the server no longer has this device', async () => {
    permission = 'granted'
    localStorage.setItem('push-device:1', '5')
    server.use(http.get(`${API}/student/profile/fcm-tokens`, () => HttpResponse.json({ status: 'success', data: { devices: [] } })))
    renderWithProviders(<PushSettings />)

    await waitFor(() => expect(localStorage.getItem('push-device:1')).toBeNull())
    expect(screen.getByRole('switch', { name: 'Push notifications' })).not.toBeChecked()
  })

  it('does not ask the server about devices until this browser has registered', async () => {
    permission = 'granted'
    let asked = 0
    server.use(http.get(`${API}/student/profile/fcm-tokens`, () => (asked++, HttpResponse.json({ status: 'success', data: { devices: [] } }))))
    renderWithProviders(<PushSettings />)
    expect(screen.getByRole('switch', { name: 'Push notifications' })).not.toBeChecked()
    await new Promise((r) => setTimeout(r, 50))
    expect(asked).toBe(0)
  })

  it('offers push in a dismissible prompt that stays dismissed', async () => {
    const first = renderWithProviders(<PushPrompt />)
    expect(screen.getByText(/Get notified about messages/)).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Dismiss' }))
    expect(first.container).toBeEmptyDOMElement()
    first.unmount()

    const again = renderWithProviders(<PushPrompt />)
    expect(again.container).toBeEmptyDOMElement()
  })

  it('does not prompt when push is blocked, unsupported or already on', () => {
    permission = 'denied'
    const blocked = renderWithProviders(<PushPrompt />)
    expect(blocked.container).toBeEmptyDOMElement()
    blocked.unmount()

    permission = 'granted'
    localStorage.setItem('push-device:1', '5')
    const on = renderWithProviders(<PushPrompt />)
    expect(on.container).toBeEmptyDOMElement()
  })
})
