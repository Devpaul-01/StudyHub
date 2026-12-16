import { Select as S } from 'radix-ui'
import { Check, ChevronDown } from 'lucide-react'
import type { ComponentProps } from 'react'
import { controlClasses } from './input'
import { cn } from '@/lib/cn'

export interface SelectOption {
  value: string
  label: string
  disabled?: boolean
}

interface SelectProps extends Omit<ComponentProps<typeof S.Root>, 'children'> {
  options: SelectOption[]
  placeholder?: string
  id?: string
  className?: string
  'aria-invalid'?: boolean
  'aria-describedby'?: string
  'aria-label'?: string
}

/** Styled single-select. Radix handles keyboard, typeahead and ARIA. */
export function Select({ options, placeholder = 'Select…', id, className, 'aria-invalid': invalid, 'aria-describedby': describedBy, 'aria-label': ariaLabel, ...root }: SelectProps) {
  return (
    <S.Root {...root}>
      <S.Trigger
        id={id}
        aria-invalid={invalid}
        aria-describedby={describedBy}
        aria-label={ariaLabel}
        className={cn(controlClasses, 'inline-flex h-10 items-center justify-between gap-2 text-left text-sm data-[placeholder]:text-muted', className)}
      >
        <S.Value placeholder={placeholder} />
        <S.Icon><ChevronDown className="size-4 text-muted" aria-hidden="true" /></S.Icon>
      </S.Trigger>
      <S.Portal>
        <S.Content position="popper" sideOffset={4} className="z-50 max-h-72 min-w-(--radix-select-trigger-width) animate-pop-in overflow-hidden rounded-md border border-line bg-surface shadow-float">
          <S.Viewport className="p-1">
            {options.map((o) => (
              <S.Item
                key={o.value}
                value={o.value}
                disabled={o.disabled}
                className="relative flex h-9 cursor-pointer items-center rounded-sm pr-8 pl-3 text-sm outline-none select-none data-[disabled]:opacity-50 data-[highlighted]:bg-primary-soft"
              >
                <S.ItemText>{o.label}</S.ItemText>
                <S.ItemIndicator className="absolute right-2"><Check className="size-4 text-primary" aria-hidden="true" /></S.ItemIndicator>
              </S.Item>
            ))}
          </S.Viewport>
        </S.Content>
      </S.Portal>
    </S.Root>
  )
}
