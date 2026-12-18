import { screen } from '@testing-library/react'
import { render } from '@testing-library/react'
import { createMemoryRouter, RouterProvider, useParams } from 'react-router'
import { describe, expect, it } from 'vitest'
import { buildRegistry } from '@/app/registry'
import feature from './feature'

function Landing() {
  const { requestId } = useParams()
  return <p>help request {requestId}</p>
}

describe('connections feature', () => {
  it('registers one nav item inside the 200 band', () => {
    expect(feature.nav).toHaveLength(1)
    const [item] = feature.nav!
    expect(item!.id).toMatch(/^connections\./)
    expect(item!.order).toBeGreaterThanOrEqual(200)
    expect(item!.order).toBeLessThan(300)
  })

  it('sends the old help-request URL to the SPA page', () => {
    const registry = buildRegistry([feature])
    const router = createMemoryRouter([...registry.standaloneRoutes, { path: '/connections/help/:requestId', element: <Landing /> }], {
      initialEntries: ['/student/connections/help/42?from=email'],
    })
    render(<RouterProvider router={router} />)
    expect(screen.getByText('help request 42')).toBeInTheDocument()
    expect(router.state.location.search).toBe('?from=email')
  })
})
