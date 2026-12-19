import { paths } from '@/app/paths'

const str = (d: Record<string, unknown> | null | undefined, k: string): string | undefined => (typeof d?.[k] === 'string' && d[k] ? (d[k] as string) : undefined)
const num = (d: Record<string, unknown> | null | undefined, k: string): number | undefined => (typeof d?.[k] === 'number' ? (d[k] as number) : undefined)

export interface Described {
  /** What happened, without the person's name (the row shows that). */
  text: string
  to?: string
}

/** One sentence per activity type. Unknown types still render, so a new backend type never breaks the page. */
export function describeActivity(type: string, data: Record<string, unknown> | null | undefined): Described {
  const title = str(data, 'assignment_title')
  const subject = str(data, 'subject')
  const thread = str(data, 'thread_title')
  const threadId = num(data, 'thread_id')
  const postId = num(data, 'post_id')
  switch (type) {
    case 'started_homework': return { text: `started ${title ?? 'an assignment'}${subject ? ` (${subject})` : ''}` }
    case 'completed_homework': return { text: `finished ${title ?? 'an assignment'}${subject ? ` (${subject})` : ''}` }
    case 'offered_help': return { text: `offered to help ${str(data, 'requester_name') ?? 'a student'} with ${title ?? 'homework'}` }
    case 'submitted_solution': return { text: `sent a solution for ${title ?? 'homework'}` }
    case 'achieved_streak': return { text: `reached a ${num(data, 'current_streak') ?? ''}-day help streak`.replace('a -day', 'a') }
    case 'thread_created': return { text: `started the thread ${thread ?? ''}`.trim(), to: threadId ? paths.thread(threadId) : undefined }
    case 'thread_joined': return { text: `joined the thread ${thread ?? ''}`.trim(), to: threadId ? paths.thread(threadId) : undefined }
    case 'thread_left': return { text: `left the thread ${thread ?? ''}`.trim() }
    case 'badge_earned': return { text: `earned the ${str(data, 'badge_name') ?? ''} badge`.replace('the  badge', 'a badge') }
    case 'reputation_level_up': return { text: `reached ${str(data, 'new_level_name') ?? 'a new reputation level'}` }
    case 'connection_accepted': return { text: `connected with ${str(data, 'other_user_name') ?? 'someone'}` }
    case 'answer_marked_solution': return { text: 'had an answer marked as the solution', to: postId ? paths.post(postId) : undefined }
    case 'message_pinned': return { text: `pinned a message${thread ? ` in ${thread}` : ''}`, to: threadId ? paths.thread(threadId) : undefined }
    case 'help_request_broadcast': return { text: `asked for help${subject ? ` with ${subject}` : ''}` }
    case 'user_signed_up': return { text: 'joined StudyHub' }
    default: return { text: 'was active' }
  }
}
