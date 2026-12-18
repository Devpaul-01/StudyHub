import { render, screen } from '@testing-library/react'
import { createMemoryRouter, RouterProvider, useParams } from 'react-router'
import { describe, expect, it } from 'vitest'
import { buildRegistry } from '@/app/registry'
import feature from './feature'

function Thread() {
  const { threadId } = useParams()
  return <p>thread {threadId}</p>
}

function open(url: string) {
  const registry = buildRegistry([feature])
  const router = createMemoryRouter(
    [...registry.standaloneRoutes, { path: '/threads', element: <p>threads list</p> }, { path: '/threads/:threadId', element: <Thread /> }],
    { initialEntries: [url] },
  )
  render(<RouterProvider router={router} />)
  return router
}

describe('threads feature', () => {
  it('registers one nav item inside the 200 band', () => {
    const [item] = feature.nav!
    expect(item!.id).toMatch(/^threads\./)
    expect(item!.order).toBeGreaterThanOrEqual(200)
    expect(item!.order).toBeLessThan(300)
  })

  it('sends the old thread page URL to the SPA room', () => {
    open('/student/threads/view/9')
    expect(screen.getByText('thread 9')).toBeInTheDocument()
  })

  it('sends the old study home to the threads list', () => {
    const router = open('/student/')
    expect(screen.getByText('threads list')).toBeInTheDocument()
    expect(router.state.location.pathname).toBe('/threads')
  })
})
