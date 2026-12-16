import { useEffect } from 'react'

const SUFFIX = 'StudyHub'

/** Set the tab title. Static titles come from `handle.title`; call this for titles that depend on data. */
export function useDocumentTitle(title: string | undefined) {
  useEffect(() => {
    if (!title) return
    const previous = document.title
    document.title = `${title} · ${SUFFIX}`
    return () => {
      document.title = previous
    }
  }, [title])
}
