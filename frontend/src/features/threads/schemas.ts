import { z } from 'zod'

// Limits mirror services/thread_service.py.
export const TITLE_MIN = 5
export const TITLE_MAX = 200
export const DESCRIPTION_MAX = 2000
export const TAGS_MAX = 5
export const TAG_MAX_LEN = 30
export const MEMBERS_MIN = 2
export const MEMBERS_MAX = 50
export const MEMBERS_DEFAULT = 10

/** Split "algebra, waves" into clean unique tags, the way the server will. */
export function parseTags(raw: string): string[] {
  const seen = new Set<string>()
  const tags: string[] = []
  for (const part of raw.split(',')) {
    const tag = part.trim().slice(0, TAG_MAX_LEN)
    if (tag && !seen.has(tag.toLowerCase())) {
      seen.add(tag.toLowerCase())
      tags.push(tag)
    }
  }
  return tags
}

export const createThreadSchema = z
  .object({
    title: z.string().trim().min(TITLE_MIN, `Use at least ${TITLE_MIN} characters`).max(TITLE_MAX, `Keep it under ${TITLE_MAX} characters`),
    description: z.string().trim().max(DESCRIPTION_MAX, `Keep it under ${DESCRIPTION_MAX} characters`),
    tags: z.string().refine((v) => parseTags(v).length <= TAGS_MAX, `Use at most ${TAGS_MAX} tags`),
    maxMembers: z.string().regex(/^\d+$/, 'Enter a number').refine((v) => Number(v) >= MEMBERS_MIN && Number(v) <= MEMBERS_MAX, `Choose between ${MEMBERS_MIN} and ${MEMBERS_MAX}`),
    requiresApproval: z.boolean(),
    memberIds: z.array(z.number()),
  })
  .refine((v) => v.memberIds.length + 1 <= Number(v.maxMembers), { path: ['memberIds'], message: 'You invited more people than the thread can hold' })

export type CreateThreadValues = z.infer<typeof createThreadSchema>

export const editThreadSchema = z.object({
  title: z.string().trim().min(TITLE_MIN, `Use at least ${TITLE_MIN} characters`).max(TITLE_MAX, `Keep it under ${TITLE_MAX} characters`),
  description: z.string().trim().max(DESCRIPTION_MAX, `Keep it under ${DESCRIPTION_MAX} characters`),
  tags: z.string().refine((v) => parseTags(v).length <= TAGS_MAX, `Use at most ${TAGS_MAX} tags`),
  maxMembers: z.string().regex(/^\d+$/, 'Enter a number').refine((v) => Number(v) >= MEMBERS_MIN && Number(v) <= MEMBERS_MAX, `Choose between ${MEMBERS_MIN} and ${MEMBERS_MAX}`),
})
export type EditThreadValues = z.infer<typeof editThreadSchema>
