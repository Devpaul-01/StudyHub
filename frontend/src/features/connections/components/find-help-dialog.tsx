import { zodResolver } from '@hookform/resolvers/zod'
import { useMutation } from '@tanstack/react-query'
import { Search } from 'lucide-react'
import { useForm } from 'react-hook-form'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent } from '@/components/ui/dialog'
import { EmptyState } from '@/components/ui/empty-state'
import { Field } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { MessageButton } from '@/features/messages/public'
import { findHelp } from '../api'
import { findHelpSchema, SUBJECT_MAX, type FindHelpValues } from '../schemas'
import { ConnectButton } from './connect-button'
import { PersonCard } from './person-card'

interface Props {
  open: boolean
  onOpenChange: (open: boolean) => void
}

const LEVELS = ['', 'Some experience', 'Good fit', 'Strong fit', 'Expert']

/** Look up people who study or are strong in a subject. */
export function FindHelpDialog({ open, onOpenChange }: Props) {
  const form = useForm<FindHelpValues>({ resolver: zodResolver(findHelpSchema), defaultValues: { subject: '' } })
  const search = useMutation({ mutationFn: findHelp })
  const { errors } = form.formState
  const onSubmit = form.handleSubmit((values) => search.mutate(values.subject))

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent title="Find someone who can help" description="Search by subject to see who studies it or is strong in it." className="max-w-xl">
        <form onSubmit={onSubmit} noValidate className="flex items-start gap-2">
          <Field label="Subject" className="flex-1" error={errors.subject?.message}>
            <Input maxLength={SUBJECT_MAX} placeholder="e.g. Calculus" {...form.register('subject')} />
          </Field>
          <Button type="submit" className="mt-[1.65rem]" loading={search.isPending}><Search aria-hidden="true" />Search</Button>
        </form>

        <div className="mt-4 grid gap-3" aria-live="polite">
          {search.isError ? <p role="alert" className="text-sm text-danger">Search failed. Try again.</p> : null}
          {search.data && search.data.helpers.length === 0 ? (
            <EmptyState title="No matches yet" description={`Nobody has listed ${search.data.subject} yet. Try a broader subject.`} />
          ) : null}
          {search.data?.helpers.map((h) => (
            <PersonCard
              key={h.user.id}
              user={h.user}
              detail={h.reason}
              aside={LEVELS[h.expertise_level] ? <Badge tone="primary">{LEVELS[h.expertise_level]}</Badge> : null}
              actions={
                <>
                  <ConnectButton userId={h.user.id} />
                  <MessageButton userId={h.user.id} />
                </>
              }
            />
          ))}
        </div>
      </DialogContent>
    </Dialog>
  )
}
