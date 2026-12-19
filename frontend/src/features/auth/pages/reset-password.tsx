import { zodResolver } from '@hookform/resolvers/zod'
import { useMutation, useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import { useForm } from 'react-hook-form'
import { Link, useNavigate, useParams } from 'react-router'
import { paths } from '@/app/paths'
import { Button } from '@/components/ui/button'
import { Field } from '@/components/ui/field'
import { FormError } from '@/components/ui/form-error'
import { Input } from '@/components/ui/input'
import { Spinner } from '@/components/ui/spinner'
import { login } from '@/core/auth/auth-service'
import { applyApiErrors } from '@/lib/forms'
import { authFlowApi } from '../api'
import { AuthCard } from '../components/auth-card'
import { authKeys } from '../keys'
import { resetPasswordSchema, type ResetPasswordValues } from '../schemas'

export function ResetPasswordPage() {
  const { token = '' } = useParams()
  const navigate = useNavigate()
  const [formError, setFormError] = useState<string>()

  // A POST on the backend, but read-only: it only checks the link and tells us whose it is.
  const link = useQuery({
    queryKey: authKeys.sub('reset-link', token),
    queryFn: ({ signal }) => authFlowApi.peekReset(token, signal),
    enabled: token !== '',
    retry: false,
    staleTime: Infinity,
    refetchOnWindowFocus: false,
  })

  const form = useForm<ResetPasswordValues>({ resolver: zodResolver(resetPasswordSchema), defaultValues: { password: '', confirm_password: '' } })
  const save = useMutation({ mutationFn: authFlowApi.setPassword, meta: { errorToast: false } })

  const onSubmit = form.handleSubmit(async (values) => {
    setFormError(undefined)
    try {
      await save.mutateAsync({ token, ...values })
    } catch (e) {
      setFormError(applyApiErrors(form, e))
      return
    }
    // The backend revokes every session and does not sign anyone in, so do it here with what the
    // user just chose. If that fails for any reason they still land on the sign-in page.
    try {
      await login({ username_or_email: link.data?.email ?? '', password: values.password })
      navigate(paths.home, { replace: true })
    } catch {
      navigate(`${paths.login}?reason=password_reset`, { replace: true })
    }
  })

  if (link.isPending) {
    return (
      <AuthCard title="Checking your link">
        <p className="flex items-center gap-3 text-muted" role="status">
          <Spinner label="" />
          One moment…
        </p>
      </AuthCard>
    )
  }

  if (link.isError) {
    return (
      <AuthCard title="This link doesn’t work">
        <div className="grid gap-4">
          <FormError message={link.error.message} />
          <Button asChild>
            <Link to={paths.forgotPassword}>Request a new link</Link>
          </Button>
        </div>
      </AuthCard>
    )
  }

  const { errors } = form.formState
  return (
    <AuthCard title="Choose a new password" subtitle={`For ${link.data.email}`}>
      <form onSubmit={onSubmit} noValidate className="grid gap-4">
        <FormError message={formError} />
        <Field label="New password" error={errors.password?.message} hint="At least 6 characters.">
          <Input type="password" autoComplete="new-password" {...form.register('password')} />
        </Field>
        <Field label="Repeat new password" error={errors.confirm_password?.message}>
          <Input type="password" autoComplete="new-password" {...form.register('confirm_password')} />
        </Field>
        <Button type="submit" size="lg" loading={save.isPending}>Save password and sign in</Button>
      </form>
    </AuthCard>
  )
}
