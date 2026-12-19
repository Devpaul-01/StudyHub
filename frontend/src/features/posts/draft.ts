/** An unsent new post, kept in this browser only so a refresh or a lost connection doesn't lose it. */
const KEY = 'studyhub:post-draft'

export interface PostDraft {
  title: string
  text_content: string
  post_type: string
  department: string
  tags: string[]
}

export function loadDraft(): PostDraft | null {
  try {
    const raw = localStorage.getItem(KEY)
    if (!raw) return null
    const d = JSON.parse(raw) as Partial<PostDraft>
    if (typeof d.title !== 'string' || typeof d.text_content !== 'string') return null
    return { title: d.title, text_content: d.text_content, post_type: d.post_type ?? 'question', department: d.department ?? '', tags: Array.isArray(d.tags) ? d.tags.filter((t): t is string => typeof t === 'string') : [] }
  } catch {
    return null
  }
}

export function saveDraft(draft: PostDraft) {
  try {
    if (!draft.title.trim() && !draft.text_content.trim() && draft.tags.length === 0) localStorage.removeItem(KEY)
    else localStorage.setItem(KEY, JSON.stringify(draft))
  } catch {
    /* storage unavailable: the draft just isn't kept */
  }
}

export function clearDraft() {
  try {
    localStorage.removeItem(KEY)
  } catch {
    /* nothing to clear */
  }
}
