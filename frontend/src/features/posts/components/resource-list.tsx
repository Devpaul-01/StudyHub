import { FileText, Link as LinkIcon, Music, Video } from 'lucide-react'
import { safeResourceUrl } from '../resources'
import type { PostResource } from '../types'

const ICON = { video: Video, audio: Music, link: LinkIcon, document: FileText } as const

/** Attachments of a post or comment: images inline, everything else as a labelled link. */
export function ResourceList({ resources }: { resources: PostResource[] | null | undefined }) {
  const items = (resources ?? []).flatMap((r) => {
    const href = safeResourceUrl(r.url)
    if (!href) return []
    const type = typeof r.type === 'string' ? r.type : 'document'
    const name = typeof r.filename === 'string' && r.filename ? r.filename : href
    return [{ href, type, name }]
  })
  if (items.length === 0) return null

  return (
    <ul className="grid gap-2" aria-label="Attachments">
      {items.map((item) => {
        if (item.type === 'image') {
          return (
            <li key={item.href}>
              <a href={item.href} target="_blank" rel="noopener noreferrer">
                <img src={item.href} alt={item.name} loading="lazy" className="max-h-96 rounded-md border border-line object-contain" />
              </a>
            </li>
          )
        }
        const Icon = ICON[item.type as keyof typeof ICON] ?? FileText
        return (
          <li key={item.href}>
            <a href={item.href} target="_blank" rel="noopener noreferrer" className="inline-flex max-w-full items-center gap-2 rounded-md border border-line px-3 py-2 text-sm font-semibold hover:bg-sunken">
              <Icon className="size-4 shrink-0 text-muted" aria-hidden="true" />
              <span className="truncate">{item.name}</span>
            </a>
          </li>
        )
      })}
    </ul>
  )
}
