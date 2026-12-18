import { zodResolver } from '@hookform/resolvers/zod'
import { useMutation } from '@tanstack/react-query'
import { useState } from 'react'
import { useForm } from 'react-hook-form'
import { Link } from 'react-router'
import { paths } from '@/app/paths'
import { Button } from '@/components/ui/button'
import { Field } from '@/components/ui/field'
import { FormError, InfoBanner } from '@/components/ui/form-error'
import { Input } from '@/components/ui/input'
import { applyApiErrors } from '@/lib/forms'
import { authFlowApi } from '../api'
import { AuthCard } from '../components/auth-card'
import { forgotPasswordSchema, type ForgotPasswordValues } from '../schemas'

export function ForgotPasswordPage() {
  const [formError, setFormError] = useState<string>()
  // The backend answers identically whether or not the account exists. Show its words as they are.
  const [message, setMessage] = useState<string>()

  const form = useForm<ForgotPasswordValues>({ resolver: zodResolver(forgotPasswordSchema), defaultValues: { identifier: '' } })
  const request = useMutation({ mutationFn: authFlowApi.requestReset, meta: { errorToast: false } })

  const onSubmit = form.handleSubmit(async (values) => {
    setFormError(undefined)
    try {
      const body = await request.mutateAsync(values.identifier)
      setMessage(body.message)
    } catch (e) {
      setFormError(applyApiErrors(form, e))
    }
  })

  const { errors } = form.formState
  return (
    <AuthCard title="Reset your password" subtitle="Enter your email or username and we’ll send a link.">
      <form onSubmit={onSubmit} noValidate className="grid gap-4">
        {message ? <InfoBanner>{message}</InfoBanner> : null}
        <FormError message={formError} />
        <Field label="Email or username" error={errors.identifier?.message}>
          <Input autoComplete="username" autoCapitalize="none" spellCheck={false} {...form.register('identifier')} />
        </Field>
        <Button type="submit" size="lg" loading={request.isPending}>{message ? 'Send again' : 'Send reset link'}</Button>
        <p className="text-sm text-muted">
          <Link to={paths.login} className="font-semibold text-primary underline underline-offset-4">Back to sign in</Link>
        </p>
      </form>
    </AuthCard>
  )
}
