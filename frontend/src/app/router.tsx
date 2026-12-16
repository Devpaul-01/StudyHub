import { createBrowserRouter, Navigate, Outlet, type RouteObject } from 'react-router'
import { FullPageLoader } from '@/components/feedback/full-page-loader'
import { PublicOnly, RequireAuth } from '@/core/auth/guards'
import { AppShell } from '@/layouts/app-shell'
import { NavigationProgress } from '@/layouts/navigation-progress'
import { NotFoundPage } from '@/layouts/not-found'
import { PublicLayout } from '@/layouts/public-layout'
import { RouteErrorBoundary } from '@/layouts/route-error'
import type { FeatureRegistry } from './registry'

function RootLayout() {
  return (
    <>
      <NavigationProgress />
      <Outlet />
    </>
  )
}

/**
 * The whole route tree. Features contribute leaves to four zones; the layouts and guards that wrap
 * each zone live here and are the same for everyone:
 *
 *   standalone  → no layout
 *   public      → PublicLayout                   (anyone)
 *   guest       → PublicLayout + PublicOnly      (visitors; signed-in users are redirected away)
 *   app         → RequireAuth + AppShell         (signed-in, fully registered users)
 */
export function buildRouteTree(registry: FeatureRegistry): RouteObject[] {
  return [
    {
      element: <RootLayout />,
      errorElement: <RouteErrorBoundary />,
      hydrateFallbackElement: <FullPageLoader />,
      children: [
        ...registry.standaloneRoutes,
        {
          element: <PublicLayout />,
          children: [
            {
              // errorElement sits on a pathless child so a crash renders INSIDE the layout, not instead of it.
              errorElement: <RouteErrorBoundary />,
              children: [{ element: <PublicOnly />, children: registry.guestRoutes }, ...registry.publicRoutes],
            },
          ],
        },
        {
          element: <RequireAuth />,
          children: [
            {
              element: <AppShell />,
              children: [
                {
                  errorElement: <RouteErrorBoundary />,
                  children: [...registry.appRoutes, { path: '*', element: <NotFoundPage />, handle: { title: 'Page not found' } }],
                },
              ],
            },
          ],
        },
        { path: '/index.html', element: <Navigate to="/" replace /> },
      ],
    },
  ]
}

export function createAppRouter(registry: FeatureRegistry) {
  return createBrowserRouter(buildRouteTree(registry))
}
