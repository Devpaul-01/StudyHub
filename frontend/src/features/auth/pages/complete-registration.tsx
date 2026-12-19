import { zodResolver } from '@hookform/resolvers/zod'
import { useMutation, useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import { useForm, useWatch } from 'react-hook-form'
import { Link, Navigate, useNavigate, useSearchParams } from 'react-router'
import { paths } from '@/app/paths'
import { Button } from '@/components/ui/button'
import { Field } from '@/components/ui/field'
import { FormError } from '@/components/ui/form-error'
import { Input } from '@/components/ui/input'
import { Spinner } from '@/components/ui/spinner'
import { isApiError } from '@/core/api'
import { isRegistrationComplete } from '@/core/auth/permissions'
import { useAuth } from '@/core/auth/use-auth'
import { applyApiErrors } from '@/lib/forms'
import { useDebouncedValue } from '@/lib/use-debounced-value'
import { authFlowApi } from '../api'
import { AuthCard } from '../components/auth-card'
import { authKeys } from '../keys'
import { completeRegistrationSchema, USERNAME_PATTERN, type CompleteRegistrationValues } from '../schemas'
import { adoptServerSession } from '../session'

function Waiting() {
  return (
    <AuthCard title="Almost there">
      <p className="flex items-center gap-3 text-muted" role="status">
        <Spinner label="" />
        One moment…
      </p>
    </AuthCard>
  )
}

/**
 * Last registration step: choose a username and a password.
 *
 * The backend needs the account's email in the body and checks the caller owns it. Where the email
 * comes from, in order: the pending user's session (email sign-up, or a reload), `?email=` (login
 * and Google redirects), then the Google sign-in proof (`google_temp_info`) for a brand-new Google
 * user who has no session yet.
 */
export function CompleteRegistrationPage() {
  const { status, user } = useAuth()
  const [params] = useSearchParams()
  const navigate = useNavigate()
  const [formError, setFormError] = useState<string>()

  const knownEmail = user?.email ?? (params.get('email')?.trim().toLowerCase() || undefined)
  const google = useQuery({
    queryKey: authKeys.sub('google-proof'),
    queryFn: ({ signal }) => authFlowApi.googleTempInfo(signal),
    enabled: status !== 'initializing' && !knownEmail,
    retry: false,
    staleTime: 0,
    refetchOnWindowFocus: false,
  })
  const email = knownEmail ?? google.data?.email ?? undefined
  const fromGoogle = !knownEmail && Boolean(google.data?.email)

  const form = useForm<CompleteRegistrationValues>({
    resolver: zodResolver(completeRegistrationSchema),
    defaultValues: { username: '', password: '', confirm_password: '' },
  })
  const cancelGoogle = useMutation({
    mutationFn: authFlowApi.clearSession,
    // Whatever the server says, the visitor leaves: a stale proof expires by itself.
    onSettled: () => navigate(paths.login, { replace: true }),
    meta: { errorToast: false },
  })
  const complete = useMutation({ mutationFn: authFlowApi.completeRegistration, meta: { errorToast: false } })

  // Live availability. Only asked once the name is well-formed and the typing has paused.
  const typed = (useWatch({ control: form.control, name: 'username' }) ?? '').trim().toLowerCase()
  const settled = useDebouncedValue(typed, 400)
  const wellFormed = USERNAME_PATTERN.test(typed)
  const availability = useQuery({
    queryKey: authKeys.sub('username', settled),
    queryFn: ({ signal }) => authFlowApi.checkUsername(settled, signal),
    enabled: wellFormed && settled === typed,
    retry: false,
    staleTime: 30_000,
    refetchOnWindowFocus: false,
  })

  if (status === 'initializing') return <Waiting />
  if (user && isRegistrationComplete(user)) return <Navigate to={paths.home} replace />
  if (!email) {
    if (google.isPending) return <Waiting />
    return (
      <AuthCard title="We can’t tell which account this is">
        <div className="grid gap-4">
          <p className="text-sm text-muted">Your sign-in may have timed out. Sign in to carry on, or open the link from your email again.</p>
          <div className="flex flex-wrap gap-2">
            <Button asChild>
              <Link to={paths.login}>Sign in</Link>
            </Button>
            <Button asChild variant="secondary">
              <Link to={paths.register}>Start again</Link>
            </Button>
          </div>
        </div>
      </AuthCard>
    )
  }

  const finish = async () => {
    await adoptServerSession()
    // Everyone lands on the optional "people you may know" step first; it has a skip.
    navigate(paths.onboarding, { replace: true })
  }

  const onSubmit = form.handleSubmit(async (values) => {
    setFormError(undefined)
    try {
      await complete.mutateAsync({ email, ...values })
      await finish()
    } catch (e) {
      if (isApiError(e) && e.kind === 'conflict') {
        await finish() // already registered: just carry on
        return
      }
      if (isApiError(e) && e.kind === 'unauthenticated') {
        setFormError('We couldn’t confirm this is your account. Sign in again, or open the link from your email.')
        return
      }
      setFormError(applyApiErrors(form, e))
    }
  })

  const { errors } = form.formState
  const usernameError = errors.username?.message ?? (availability.isError && settled === typed ? availability.error.message : undefined)
  let usernameHint: string | undefined = '3-20 lowercase letters and numbers.'
  if (wellFormed && (availability.isFetching || settled !== typed)) usernameHint = 'Checking…'
  else if (wellFormed && availability.data?.available) usernameHint = `@${typed} is available.`

  return (
    <AuthCard title="Choose your username" subtitle={<>Finishing sign-up for <strong className="font-semibold text-fg">{email}</strong></>}>
      <form onSubmit={onSubmit} noValidate className="grid gap-4">
        <FormError message={formError} />
        <Field label="Username" error={usernameError} hint={usernameError ? undefined : usernameHint}>
          <Input autoComplete="username" autoCapitalize="none" spellCheck={false} {...form.register('username')} />
        </Field>
        <Field label="Password" error={errors.password?.message} hint="At least 6 characters.">
          <Input type="password" autoComplete="new-password" {...form.register('password')} />
        </Field>
        <Field label="Repeat password" error={errors.confirm_password?.message}>
          <Input type="password" autoComplete="new-password" {...form.register('confirm_password')} />
        </Field>
        <Button type="submit" size="lg" loading={complete.isPending}>Finish sign-up</Button>
        {fromGoogle ? (
          <Button type="button" variant="ghost" loading={cancelGoogle.isPending} onClick={() => cancelGoogle.mutate()}>
            Not you? Cancel
          </Button>
        ) : null}
      </form>
    </AuthCard>
  )
}
