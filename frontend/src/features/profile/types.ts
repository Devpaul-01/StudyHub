/** Hand-written against `routes/student/profile.py` (`view_profile`), checked against a running backend. */
export type ConnectionStatus = 'none' | 'connected' | 'pending_sent' | 'pending_received' | 'blocked'

export interface ProfileBadge {
  id: number
  name: string
  description: string
  icon: string
  rarity: string
  earned_at: string
  is_featured: boolean
}

export interface ProfilePost {
  id: number
  title: string
  post_type: string
  likes_count: number
  comments_count: number
  posted_at: string
  is_solved: boolean
  /** Added to the payload for this screen; absent on older backends. */
  is_pinned?: boolean
}

export interface ProfileThread {
  id: number
  title: string
  member_count: number
  is_creator: boolean
  last_activity: string
}

export interface PublicProfile {
  type: 'public'
  user: {
    id: number
    username: string
    name: string
    bio: string | null
    avatar: string | null
    department: string | null
    class_level: string | null
    reputation: number
    reputation_level: string
    /** `null` when the owner hides activity details. */
    login_streak: number | null
    joined_at: string
    last_active: string | null
    active_status: boolean
  }
  stats: { total_posts: number; total_comments: number; total_threads: number; total_helpful: number }
  badges: ProfileBadge[]
  recent_posts: ProfilePost[]
  active_threads: ProfileThread[]
  skills: string[]
  learning_goals: string[]
  connection_status: ConnectionStatus
  is_own_profile: boolean
}

export interface PrivateProfile {
  type: 'private'
  user: {
    id: number
    username: string
    name: string
    avatar: string | null
    department: string | null
    class_level: string | null
    pinned_posts: Pick<ProfilePost, 'id' | 'title' | 'post_type' | 'posted_at'>[]
  }
  privacy: { is_private: boolean; message: string }
  connection_status: ConnectionStatus
  last_active: string | null
  is_own_profile: false
}

export type ProfileView = PublicProfile | PrivateProfile
