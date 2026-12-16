import { isRouteErrorResponse, Link, useRouteError } from 'react-router'
import { Button } from '@/components/ui/button'
import { ErrorState } from '@/components/ui/error-state'
import { ApiError, isApiError } from '@/core/api'

/**
 * Error boundary for routes. Shown inside the layout that owns it, so a crash in one page leaves the
 * sidebar and header usable. Set as `errorElement` on the shell and root; features rarely need their own.
 */
export function RouteErrorBoundary() {
  const error = useRouteError()

  let apiError: ApiError | undefined
  if (isApiError(error)) apiError = error
  else if (isRouteErrorResponse(error) && error.status === 404) apiError = new ApiError({ kind: 'not_found', message: 'This page doesn’t exist.' })

  if (import.meta.env.DEV && !apiError) console.error(error)

  return (
    <div className="mx-auto grid max-w-lg gap-4 p-6">
      <ErrorState
        error={apiError ?? new Error('render')}
        onRetry={apiError && apiError.kind !== 'not_found' ? () => window.location.reload() : undefined}
        description={apiError ? undefined : 'This page hit a problem and couldn’t be shown. Reload to try again, or head back home.'}
      />
      <div className="flex justify-center gap-2">
        {!apiError || apiError.kind === 'not_found' ? (
          <Button variant="secondary" onClick={() => window.location.reload()}>Reload</Button>
        ) : null}
        <Button asChild variant="ghost"><Link to="/">Go home</Link></Button>
      </div>
    </div>
  )
}
