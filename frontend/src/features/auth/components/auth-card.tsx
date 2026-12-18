import type { ReactNode } from 'react'

/** The card every pre-session page sits in (same surface as the sign-in page). */
export function AuthCard({ title, subtitle, children }: { title: string; subtitle?: ReactNode; children: ReactNode }) {
  return (
    <div className="rounded-lg border border-line bg-surface p-6 sm:p-8">
      <h1 className="font-title text-3xl">{title}</h1>
      {subtitle ? <p className="mt-1 text-muted">{subtitle}</p> : null}
      <div className="mt-6">{children}</div>
    </div>
  )
}
