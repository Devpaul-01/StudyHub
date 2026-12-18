import { useQuery } from '@tanstack/react-query'
import { useEffect } from 'react'
import { Link, useNavigate, useParams } from 'react-router'
import { paths } from '@/app/paths'
import { Button } from '@/components/ui/button'
import { FormError } from '@/components/ui/form-error'
import { Spinner } from '@/components/ui/spinner'
import { isApiError } from '@/core/api'
import { isRegistrationComplete } from '@/core/auth/permissions'
import { authFlowApi } from '../api'
import { AuthCard } from '../components/auth-card'
import { authKeys } from '../keys'
import { adoptServerSession } from '../session'

/**
 * The page behind the emailed link. The token is single-use and is spent by the POST, so the call
 * must happen once per visit. It runs as a query keyed by the token: every mount for the same
 * token (React StrictMode's second mount, two components, a re-render) shares one request, and the
 * result is never refetched on focus or remount.
 */
export function VerifyEmailPage() {
  const { token = '' } = useParams()
  const navigate = useNavigate()

  const verify = useQuery({
    queryKey: authKeys.sub('verify-email', token),
    queryFn: () => authFlowApi.verifyEmail(token),
    enabled: token !== '',
    retry: false,
    retryOnMount: false,
    staleTime: Infinity,
    refetchOnMount: false,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  })

  const verified = verify.isSuccess
  useEffect(() => {
    if (!verified) return
    let cancelled = false
    void adoptServerSession().then((user) => {
      if (!cancelled) navigate(user && isRegistrationComplete(user) ? paths.home : paths.completeRegistration, { replace: true })
    })
    return () => {
      cancelled = true
    }
  }, [verified, navigate])

  if (verify.isError) {
    // "Already used" is a normal outcome (a mail scanner or a second click), not a broken link.
    const alreadyUsed = isApiError(verify.error) && (verify.error.data as { already_verified?: boolean } | undefined)?.already_verified === true
    return (
      <AuthCard title={alreadyUsed ? 'Link already used' : 'This link doesn’t work'}>
        <div className="grid gap-4">
          <FormError message={verify.error.message} />
          <div className="flex flex-wrap gap-2">
            <Button asChild>
              <Link to={paths.login}>Sign in</Link>
            </Button>
            {alreadyUsed ? null : (
              <Button asChild variant="secondary">
                <Link to={paths.register}>Get a new link</Link>
              </Button>
            )}
          </div>
          {alreadyUsed ? null : <p className="text-sm text-muted">Sign up again with the same email and we’ll send a fresh link.</p>}
        </div>
      </AuthCard>
    )
  }

  return (
    <AuthCard title="Confirming your email">
      <p className="flex items-center gap-3 text-muted" role="status">
        <Spinner label="" />
        One moment…
      </p>
    </AuthCard>
  )
}
