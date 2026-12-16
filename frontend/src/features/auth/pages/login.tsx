import { zodResolver } from '@hookform/resolvers/zod'
import { useMutation } from '@tanstack/react-query'
import { useState } from 'react'
import { useForm } from 'react-hook-form'
import { useNavigate, useSearchParams } from 'react-router'
import { Button } from '@/components/ui/button'
import { Field } from '@/components/ui/field'
import { FormError, InfoBanner } from '@/components/ui/form-error'
import { Input } from '@/components/ui/input'
import { login } from '@/core/auth/auth-service'
import { AUTH_PATHS } from '@/core/auth/paths'
import { applyApiErrors } from '@/lib/forms'
import { safeRedirectPath } from '@/lib/safe-redirect'
import { loginSchema, type LoginValues } from '../schemas'

export function LoginPage() {
  const navigate = useNavigate()
  const [params] = useSearchParams()
  const [formError, setFormError] = useState<string>()

  const form = useForm<LoginValues>({ resolver: zodResolver(loginSchema), defaultValues: { username_or_email: '', password: '' } })
  const signIn = useMutation({ mutationFn: login, meta: { errorToast: false } })

  const onSubmit = form.handleSubmit(async (values) => {
    setFormError(undefined)
    try {
      await signIn.mutateAsync(values)
      navigate(safeRedirectPath(params.get('next'), AUTH_PATHS.home), { replace: true })
    } catch (e) {
      setFormError(applyApiErrors(form, e))
    }
  })

  const { errors } = form.formState

  return (
    <div className="rounded-lg border border-line bg-surface p-6 sm:p-8">
      <h1 className="font-title text-3xl">Sign in</h1>
      <p className="mt-1 text-muted">Pick up where you left off.</p>

      <form onSubmit={onSubmit} noValidate className="mt-6 grid gap-4">
        {params.get('reason') === 'expired' ? <InfoBanner>Your session expired. Sign in again to continue.</InfoBanner> : null}
        <FormError message={formError} />
        <Field label="Username or email" error={errors.username_or_email?.message}>
          <Input autoComplete="username" autoCapitalize="none" spellCheck={false} {...form.register('username_or_email')} />
        </Field>
        <Field label="Password" error={errors.password?.message}>
          <Input type="password" autoComplete="current-password" {...form.register('password')} />
        </Field>
        <Button type="submit" size="lg" loading={signIn.isPending}>Sign in</Button>
      </form>
    </div>
  )
}
