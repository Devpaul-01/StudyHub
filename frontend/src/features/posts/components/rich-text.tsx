import { Fragment } from 'react'
import { Link } from 'react-router'
import { paths } from '@/app/paths'
import { cn } from '@/lib/cn'

/**
 * Post and comment bodies are plain text (the backend stores and validates them as text). They are
 * rendered as React text nodes, never as HTML, with two conveniences: `https://` links become
 * links and `@username` becomes a profile link. Line breaks are kept.
 */
const TOKEN = /(https?:\/\/[^\s<>"']+[^\s<>"'.,;:!?)\]]|@[a-z0-9]{3,20}\b)/gi

export function RichText({ text, className }: { text: string; className?: string }) {
  const parts = text.split(TOKEN)
  return (
    <p className={cn('break-words whitespace-pre-wrap', className)}>
      {parts.map((part, i) => {
        if (i % 2 === 0) return <Fragment key={i}>{part}</Fragment>
        if (part.startsWith('@')) {
          return (
            <Link key={i} to={paths.profile(part.slice(1).toLowerCase())} className="font-semibold text-primary hover:underline">
              {part}
            </Link>
          )
        }
        // Only https is made clickable; a plain http link stays as text.
        if (!part.toLowerCase().startsWith('https://')) return <Fragment key={i}>{part}</Fragment>
        return (
          <a key={i} href={part} target="_blank" rel="noopener noreferrer nofollow" className="text-primary underline underline-offset-2 hover:text-primary-hover">
            {part}
          </a>
        )
      })}
    </p>
  )
}
