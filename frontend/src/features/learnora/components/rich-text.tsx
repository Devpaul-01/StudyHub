import { Fragment } from 'react'

/**
 * Replies are plain text with ``` fenced code blocks. Everything is rendered as text nodes, so nothing the
 * model (or an attached file) says can inject markup. Fuller Markdown would need a parser dependency.
 */
export function RichText({ text }: { text: string }) {
  const parts = text.split(/```/)
  return (
    <>
      {parts.map((part, i) => {
        if (i % 2 === 1) {
          // First line of a fence is the language tag.
          const nl = part.indexOf('\n')
          const lang = nl === -1 ? '' : part.slice(0, nl).trim()
          const code = (nl === -1 ? part : part.slice(nl + 1)).replace(/\n$/, '')
          return (
            <pre key={i} className="my-2 overflow-x-auto rounded-md bg-sunken p-3 text-sm text-fg" tabIndex={0} aria-label={lang ? `${lang} code` : 'Code'}>
              <code className="font-mono">{code}</code>
            </pre>
          )
        }
        return part.trim() === '' ? <Fragment key={i} /> : <p key={i} className="whitespace-pre-wrap break-words">{part.replace(/^\n+|\n+$/g, '')}</p>
      })}
    </>
  )
}
