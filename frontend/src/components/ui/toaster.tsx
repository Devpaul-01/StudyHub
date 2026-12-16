import { Toaster as Sonner, toast } from 'sonner'
import { useTheme } from '@/core/theme/theme'

/** Mounted once in AppProviders. Fire toasts with `toast.success('Saved')` etc. */
export function Toaster() {
  const { resolved } = useTheme()
  return (
    <Sonner
      theme={resolved}
      position="bottom-right"
      closeButton
      toastOptions={{
        classNames: {
          toast: '!rounded-md !border !border-line !bg-surface !text-fg !shadow-float !font-sans',
          description: '!text-muted',
        },
      }}
    />
  )
}

export { toast }
