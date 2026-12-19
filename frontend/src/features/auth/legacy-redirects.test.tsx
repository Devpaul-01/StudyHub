import { render, screen } from '@testing-library/react'
import { createMemoryRouter, RouterProvider, useLocation } from 'react-router'
import { buildRegistry, loadFeatures } from '@/app/registry'

function Here() {
  const { pathname, search, hash } = useLocation()
  return <p data-testid="here">{`${pathname}${search}${hash}`}</p>
}

/** The redirects the Entry & Community contract (plan section 3) promises, with a real-looking URL each. */
const CASES: [from: string, to: string][] = [
  ['/student/login', '/login'],
  ['/student/login?error=oauth_failed', '/login?error=oauth_failed'],
  ['/student/register', '/register'],
  ['/student/verify-email/tok123', '/verify-email/tok123'],
  ['/student/verify-reset/tok456', '/reset-password/tok456'],
  ['/student/reset-password', '/forgot-password'],
  ['/student/complete-registration?email=a%40b.edu', '/complete-registration?email=a%40b.edu'],
  ['/student/onboard/a%40b.edu', '/complete-registration'],
  ['/student/profile/homepage', '/'],
  ['/student/posts/view/42', '/posts/42'],
  ['/student/search?q=calculus', '/search?q=calculus'],
]

describe('legacy redirects (Entry & Community)', () => {
  it.each(CASES)('%s lands on %s', async (from, to) => {
    const { standaloneRoutes } = buildRegistry(loadFeatures())
    const router = createMemoryRouter([...standaloneRoutes, { path: '*', element: <Here /> }], { initialEntries: [from] })
    render(<RouterProvider router={router} />)
    expect((await screen.findByTestId('here')).textContent).toBe(to)
  })
})
