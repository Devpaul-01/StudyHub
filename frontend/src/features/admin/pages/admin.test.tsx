import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen } from '@testing-library/react'
import { AdminPage } from './admin'

const role = vi.hoisted(() => ({ value: 'moderator' }))
vi.mock('@/core/auth/use-auth', () => ({ useAuth: () => ({ user: { role: role.value } }) }))
vi.mock('../api', () => {
  const never = () => new Promise(() => {})
  return { adminApi: { health: never, scheduler: never, providers: never, reports: never } }
})

function renderAs(value: string) {
  role.value = value
  render(
    <QueryClientProvider client={new QueryClient()}>
      <AdminPage />
    </QueryClientProvider>,
  )
}

it.each([
  ['moderator', true, false],
  ['system', false, true],
  ['admin', true, true],
])('shows %s only the panels the API allows', (value, moderation, operations) => {
  renderAs(value)
  expect(!!screen.queryByRole('heading', { name: 'Moderation queue' })).toBe(moderation)
  expect(!!screen.queryByRole('heading', { name: 'Operations' })).toBe(operations)
})

it('offers only the snapshot periods the API accepts', () => {
  renderAs('admin')
  expect(screen.getAllByRole('button', { name: /snapshot$/ }).map((b) => b.textContent)).toEqual(['Take weekly snapshot', 'Take monthly snapshot'])
})
