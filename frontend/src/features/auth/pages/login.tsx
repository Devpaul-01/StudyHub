import { zodResolver } from '@hookform/resolvers/zod'
import { useMutation } from '@tanstack/react-query'
import { useState } from 'react'
import { useForm } from 'react-hook-form'
import { Link, useNavigate, useSearchParams } from 'react-router'
import { paths } from '@/app/paths'
import { Button } from '@/components/ui/button'
import { Field } from '@/components/ui/field'
import { FormError, InfoBanner } from '@/components/ui/form-error'
import { Input } from '@/components/ui/input'
import { login } from '@/core/auth/auth-service'
import { AUTH_PATHS } from '@/core/auth/paths'
import { applyApiErrors } from '@/lib/forms'
import { safeRedirectPath } from '@/lib/safe-redirect'
import { GoogleButton, OrDivider } from '../components/google-button'
import { registrationRedirect } from '../legacy-paths'
import { loginSchema, type LoginValues } from '../schemas'

/** What the Google callback puts in `?error=` when it sends someone back here. */
const GOOGLE_ERRORS: Record<string, string> = {
  oauth_failed: 'Google sign-in didn’t work. Try again, or sign in with your email and password.',
  email_not_verified: 'Google hasn’t verified that email address, so we can’t sign you in with it.',
  account_exists_use_password: 'That email already has a StudyHub account with a password. Sign in with your password below.',
  account_inactive: 'This account isn’t active. Contact support if you think that’s a mistake.',
}

export function LoginPage() {
  const navigate = useNavigate()
  const [params] = useSearchParams()
  const [formError, setFormError] = useState<string>()

  const form = useForm<LoginValues>({ resolver: zodResolver(loginSchema), defaultValues: { username_or_email: '', password: '' } })
  const signIn = useMutation({ mutationFn: login, meta: { errorToast: false } })

  const onSubmit = form.handleSubmit(async (values) => {
    setFormError(undefined)
    try {
      const result = await signIn.mutateAsync(values)
      // A half-registered account is sent to finish first; the server's own path is never followed.
      navigate(registrationRedirect(result.redirect) ?? safeRedirectPath(params.get('next'), AUTH_PATHS.home), { replace: true })
    } catch (e) {
      setFormError(applyApiErrors(form, e))
    }
  })

  const { errors } = form.formState
  const googleError = GOOGLE_ERRORS[params.get('error') ?? '']

  return (
    <div className="rounded-lg border border-line bg-surface p-6 sm:p-8">
      <h1 className="font-title text-3xl">Sign in</h1>
      <p className="mt-1 text-muted">Pick up where you left off.</p>

      <div className="mt-6 grid gap-4">
        <GoogleButton />
        <OrDivider />
      </div>

      <form onSubmit={onSubmit} noValidate className="mt-4 grid gap-4">
        {params.get('reason') === 'expired' ? <InfoBanner>Your session expired. Sign in again to continue.</InfoBanner> : null}
        {params.get('reason') === 'password_reset' ? <InfoBanner>Your password was changed. Sign in with the new one.</InfoBanner> : null}
        <FormError message={googleError} />
        <FormError message={formError} />
        <Field label="Username or email" error={errors.username_or_email?.message}>
          <Input autoComplete="username" autoCapitalize="none" spellCheck={false} {...form.register('username_or_email')} />
        </Field>
        <Field label="Password" error={errors.password?.message}>
          <Input type="password" autoComplete="current-password" {...form.register('password')} />
        </Field>
        <Button type="submit" size="lg" loading={signIn.isPending}>Sign in</Button>
        <p className="flex flex-wrap justify-between gap-2 text-sm text-muted">
          <Link to={paths.forgotPassword} className="font-semibold text-primary underline underline-offset-4">Forgot your password?</Link>
          <span>
            New here? <Link to={paths.register} className="font-semibold text-primary underline underline-offset-4">Create an account</Link>
          </span>
        </p>
      </form>
    </div>
  )
}
