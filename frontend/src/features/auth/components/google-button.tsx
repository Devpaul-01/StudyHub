import { buildUrl } from '@/core/api'
import { Button } from '@/components/ui/button'

/**
 * Google sign-in is a full-page navigation through the API proxy, not an XHR: the OAuth redirect
 * chain needs the browser. The callback comes back to a `/student/...` URL the legacy redirects handle.
 */
export function GoogleButton({ label = 'Continue with Google' }: { label?: string }) {
  const href = buildUrl('/google/start', 'proxy').pathname
  return (
    <Button asChild variant="secondary" size="lg" className="w-full">
      <a href={href}>
        <svg viewBox="0 0 24 24" aria-hidden="true" className="size-4">
          <path fill="currentColor" d="M21.35 11.1H12v2.98h5.35c-.23 1.4-1.65 4.1-5.35 4.1-3.22 0-5.85-2.67-5.85-5.95S8.78 6.28 12 6.28c1.83 0 3.06.78 3.76 1.45l2.56-2.47C16.68 3.72 14.58 2.8 12 2.8 6.92 2.8 2.8 6.92 2.8 12S6.92 21.2 12 21.2c5.28 0 8.78-3.7 8.78-8.93 0-.6-.07-1.06-.15-1.17z" />
        </svg>
        {label}
      </a>
    </Button>
  )
}

/** A thin "or" rule between the Google button and the password form. */
export function OrDivider() {
  return (
    <div className="flex items-center gap-3 text-sm text-muted" role="separator" aria-label="or">
      <span className="h-px flex-1 bg-line" />
      or
      <span className="h-px flex-1 bg-line" />
    </div>
  )
}
