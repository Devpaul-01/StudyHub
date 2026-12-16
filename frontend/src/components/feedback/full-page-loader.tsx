import { Spinner } from '@/components/ui/spinner'

/** Shown while the session or a lazily loaded route is resolving. */
export function FullPageLoader({ label = 'Loading' }: { label?: string }) {
  return (
    <div className="flex min-h-[50dvh] items-center justify-center text-primary">
      <Spinner className="size-7" label={label} />
    </div>
  )
}
