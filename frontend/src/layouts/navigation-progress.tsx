import { useNavigation } from 'react-router'

/** Thin bar under the top edge while a route (or its lazy chunk) is loading. */
export function NavigationProgress() {
  const { state } = useNavigation()
  const busy = state !== 'idle'
  return (
    <div aria-hidden="true" className="pointer-events-none fixed inset-x-0 top-0 z-[60] h-0.5 overflow-hidden">
      <div className={busy ? 'h-full w-1/3 animate-[nav-progress_1s_ease-in-out_infinite] bg-primary' : 'hidden'} />
    </div>
  )
}
