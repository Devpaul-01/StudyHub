import { z } from 'zod'

/** Limits mirror `services/post_validation.py`. */
export const TITLE_MAX = 200
export const TEXT_MAX = 20000
export const MAX_TAGS = 5
export const MAX_RESOURCES = 10
export const THREAD_TITLE_MAX = 200

export const POST_TYPES = [
  { value: 'question', label: 'Question', hint: 'Ask for help with something you’re stuck on.' },
  { value: 'discussion', label: 'Discussion', hint: 'Start a conversation about a topic.' },
  { value: 'resource', label: 'Resource', hint: 'Share notes, links or files.' },
  { value: 'problem', label: 'Problem', hint: 'Post a problem for others to solve.' },
  { value: 'announcement', label: 'Announcement', hint: 'Let people know about something.' },
] as const

export const postFormSchema = z.object({
  title: z.string().trim().min(1, 'Add a title').max(TITLE_MAX, `Keep the title under ${TITLE_MAX} characters`),
  text_content: z.string().max(TEXT_MAX, `Keep the post under ${TEXT_MAX.toLocaleString()} characters`),
  post_type: z.enum(['question', 'discussion', 'announcement', 'resource', 'problem']),
  department: z.string().trim().max(100, 'Keep the department under 100 characters'),
  thread_enabled: z.boolean(),
  thread_title: z.string().trim().max(THREAD_TITLE_MAX),
})

export type PostFormValues = z.infer<typeof postFormSchema>

/** `#Calculus, study-group` → `calculus`; the server lower-cases and de-duplicates too. */
export function normalizeTag(raw: string) {
  return raw.trim().replace(/^#+/, '').toLowerCase().slice(0, 30)
}
