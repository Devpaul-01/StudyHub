import { useMemo } from 'react'
import { RouterProvider } from 'react-router'
import { initializeSession } from '@/core/auth/auth-service'
import { useEffect } from 'react'
import { AppProviders } from './providers'
import { getRegistry } from './registry'
import { createAppRouter } from './router'

export function App() {
  const router = useMemo(() => createAppRouter(getRegistry()), [])

  useEffect(() => {
    void initializeSession().catch(() => {
      /* status is now "unavailable"; the route guard renders a retry state */
    })
  }, [])

  return (
    <AppProviders>
      <RouterProvider router={router} />
    </AppProviders>
  )
}
