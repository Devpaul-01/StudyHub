import { Link, Outlet } from 'react-router'
import { Wordmark } from './logo'

/**
 * Layout for signed-out pages (login, register, password reset). The ruled-paper background and
 * margin line are the product's one decorative motif: a study notebook.
 */
export function PublicLayout() {
  return (
    <div className="relative flex min-h-dvh flex-col bg-bg">
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 opacity-60 [background-image:repeating-linear-gradient(to_bottom,transparent_0,transparent_31px,var(--border)_31px,var(--border)_32px)] before:absolute before:inset-y-0 before:left-6 before:w-px before:bg-primary/40 sm:before:left-16"
      />
      <header className="relative px-6 py-5 sm:px-16">
        <Link to="/" className="inline-flex rounded-sm" aria-label="StudyHub home"><Wordmark /></Link>
      </header>
      <main id="main" tabIndex={-1} className="relative mx-auto flex w-full max-w-md flex-1 flex-col justify-center px-4 pb-16 outline-none">
        <Outlet />
      </main>
    </div>
  )
}
