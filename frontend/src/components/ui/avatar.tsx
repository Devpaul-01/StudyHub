import { Avatar as A } from 'radix-ui'
import { cva, type VariantProps } from 'class-variance-authority'
import { cn } from '@/lib/cn'

const avatarVariants = cva('relative inline-flex shrink-0 items-center justify-center overflow-hidden rounded-full bg-primary-soft font-bold text-primary select-none', {
  variants: { size: { xs: 'size-6 text-[0.625rem]', sm: 'size-8 text-xs', md: 'size-10 text-sm', lg: 'size-14 text-lg', xl: 'size-24 text-2xl' } },
  defaultVariants: { size: 'md' },
})

export function initialsOf(name: string | null | undefined) {
  const parts = (name ?? '').trim().split(/[\s_.-]+/).filter(Boolean)
  if (parts.length === 0) return '?'
  const first = parts[0]![0]!
  const second = parts.length > 1 ? parts[parts.length - 1]![0]! : (parts[0]![1] ?? '')
  return (first + second).toUpperCase()
}

interface AvatarProps extends VariantProps<typeof avatarVariants> {
  name?: string | null
  src?: string | null
  className?: string
}

/** User avatar with an initials fallback. `name` is also used as the accessible label. */
export function UserAvatar({ name, src, size, className }: AvatarProps) {
  return (
    <A.Root className={cn(avatarVariants({ size }), className)}>
      {src ? <A.Image src={src} alt={name ?? ''} className="size-full object-cover" /> : null}
      <A.Fallback delayMs={src ? 300 : 0} aria-label={name ?? undefined}>{initialsOf(name)}</A.Fallback>
    </A.Root>
  )
}
