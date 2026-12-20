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
import { errorMessage } from '@/core/api'
import { applyApiErrors } from '@/lib/forms'
import { authFlowApi } from '../api'
import { AuthCard } from '../components/auth-card'
import { GoogleButton, OrDivider } from '../components/google-button'
import { registerSchema, type RegisterValues } from '../schemas'

export function RegisterPage() {
  const [formError, setFormError] = useState<string>()
  const [sent, setSent] = useState<{ email: string; message: string }>()
  const [resendNote, setResendNote] = useState<{ tone: 'info' | 'error'; text: string }>()

  const form = useForm<RegisterValues>({ resolver: zodResolver(registerSchema), defaultValues: { full_name: '', email: '' } })
  const register = useMutation({ mutationFn: authFlowApi.register, meta: { errorToast: false } })
  const resend = useMutation({ mutationFn: authFlowApi.resendVerification, meta: { errorToast: false } })

  const onSubmit = form.handleSubmit(async (values) => {
    setFormError(undefined)
    try {
      const body = await register.mutateAsync(values)
      setSent({ email: values.email, message: body.message })
    } catch (e) {
      setFormError(applyApiErrors(form, e))
    }
  })

  const onResend = async () => {
    if (!sent) return
    setResendNote(undefined)
    try {
      const body = await resend.mutateAsync(sent.email)
      setResendNote({ tone: 'info', text: body.message })
    } catch (e) {
      setResendNote({ tone: 'error', text: errorMessage(e) })
    }
  }

  if (sent) {
    return (
      <AuthCard title="Check your email" subtitle={sent.message}>
        <div className="grid gap-4">
          <p className="text-sm">
            We sent the link to <strong className="font-semibold">{sent.email}</strong>. Open it on this device to continue.
          </p>
          {resendNote?.tone === 'info' ? <InfoBanner>{resendNote.text}</InfoBanner> : null}
          <FormError message={resendNote?.tone === 'error' ? resendNote.text : undefined} />
          <div className="flex flex-wrap gap-2">
            <Button variant="secondary" onClick={() => void onResend()} loading={resend.isPending}>
              Send the link again
            </Button>
            <Button
              variant="ghost"
              onClick={() => {
                setSent(undefined)
                setResendNote(undefined)
              }}
            >
              Use a different email
            </Button>
          </div>
          <p className="text-sm text-muted">
            Already confirmed? <Link to={paths.login} className="font-semibold text-primary underline underline-offset-4">Sign in</Link>
          </p>
        </div>
      </AuthCard>
    )
  }

  const { errors } = form.formState
  return (
    <AuthCard title="Create your account" subtitle="Join your classmates on StudyHub.">
      <div className="grid gap-4">
        <GoogleButton label="Sign up with Google" />
        <OrDivider />
        <form onSubmit={onSubmit} noValidate className="grid gap-4">
          <FormError message={formError} />
          <Field label="Full name" error={errors.full_name?.message}>
            <Input autoComplete="name" {...form.register('full_name')} />
          </Field>
          <Field label="Email" error={errors.email?.message} hint="We’ll send a confirmation link here.">
            <Input type="email" autoComplete="email" autoCapitalize="none" spellCheck={false} {...form.register('email')} />
          </Field>
          <Button type="submit" size="lg" loading={register.isPending}>Create account</Button>
        </form>
        <p className="text-sm text-muted">
          Already have an account? <Link to={paths.login} className="font-semibold text-primary underline underline-offset-4">Sign in</Link>
        </p>
      </div>
    </AuthCard>
  )
}
