import { AtSign, Award, Bell, HandHelping, Heart, MessageCircle, MessagesSquare, Sparkles, UserPlus } from 'lucide-react'

/** The icon for a notification type (the types are listed in services/notification_types.py). */
export function TypeIcon({ type, className }: { type: string; className?: string }) {
  const p = { className, 'aria-hidden': true } as const
  if (type.startsWith('connection') || type === 'instant_connection') return <UserPlus {...p} />
  if (type.includes('mention')) return <AtSign {...p} />
  if (type.startsWith('thread_')) return <MessagesSquare {...p} />
  if (type.startsWith('help') || type.startsWith('homework')) return <HandHelping {...p} />
  if (type === 'badge_earned' || type === 'reputation_level_up') return <Award {...p} />
  if (type === 'like') return <Heart {...p} />
  if (type === 'comment' || type.startsWith('post_follow') || type === 'solution_accepted') return <MessageCircle {...p} />
  if (type === 'welcome') return <Sparkles {...p} />
  return <Bell {...p} />
}
