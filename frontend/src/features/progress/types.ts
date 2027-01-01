/** Checked against `routes/student/{leaderboard,badges,reputation,analytics}.py` on a running backend. */

// ---- shared ----
export interface LevelRef {
  name: string
  icon: string
  /** The backend also sends a hex `color`; it is ignored so colour stays on the design tokens. */
  color?: string
}

export interface PersonRef {
  id: number
  name: string
  username: string | null
  avatar: string | null
  department?: string | null
  class_level?: string | null
}

// ---- leaderboard ----
export type Period = 'daily' | 'weekly' | 'monthly' | 'all_time'
export type Scope = 'global' | 'department' | 'connections' | 'score'

export interface LeaderboardEntry {
  rank: number
  /** Change since the last snapshot; `null` when there is none. */
  rank_change: number | null
  is_you: boolean
  score: number
  connection_status: string | null
  user: PersonRef
  reputation: { total: number; level: LevelRef }
  stats: { total_helpful: number; total_helps_given: number; total_posts: number }
  streaks: { help_streak_current: number; login_streak: number }
}

export interface LeaderboardPage {
  leaderboard: LeaderboardEntry[]
  pagination: { page: number; limit: number; total: number; has_more: boolean }
  period: Period
  department?: string
  your_position: { rank: number; score: number; percentile: number; total_users: number } | null
}

export interface ConnectionsBoard {
  leaderboard: LeaderboardEntry[]
  period: Period
  total_friends: number
  your_rank: number | null
}

export interface LeaderboardFilters {
  departments: string[]
  periods: { key: Period; label: string; description: string }[]
  your_department: string | null
}

export interface LeaderboardStats {
  total_students: number
  active_this_week: number
  avg_reputation: number
  week_rep_earned: number
  top_department: { name: string; total_rep: number; member_count: number } | null
  top_gainer_this_week: { name: string; username: string | null; avatar: string | null; gain?: number } | null
  top_scorer_all_time: { name: string; username: string | null; avatar: string | null; level: string; reputation: number; user_id: number } | null
}

export interface MyRank {
  period: Period
  score: { all_time: number; period?: number; active_days_30d?: number } & Record<string, number | undefined>
  rank: { global: number; department: number | null; department_name: string | null; percentile: number; total_users: number; change: number | null }
  level: { current: { name: string; icon: string; min: number; max: number }; points_to_next: number | null; progress_pct: number }
}

export interface Nearby {
  nearby: LeaderboardEntry[]
  period: Period
  your_rank: number | null
  your_score: number
}

export interface RisingStar {
  rank: number
  weekly_gain: number
  is_you: boolean
  user: PersonRef
  reputation: { total: number; level: LevelRef }
  streaks: { help_streak_current: number; login_streak: number }
}
export interface RisingStars {
  rising_stars: RisingStar[]
  period_days: number
  department: string | null
}

export interface RankHistory {
  history: { date: string; global_rank: number | null; dept_rank: number | null; score: number }[]
  weeks_back: number
}

export interface ScoreBreakdown {
  period: Period
  total_period_score: number
  total_positive: number
  total_negative: number
  all_time_rep: number
  by_action: Record<string, { count: number; total_points: number }>
  recent_events: { action: string; points_change: number; created_at: string; related_type: string | null; related_id: number | null }[]
  level: { name: string; icon: string; min: number; max: number }
  streaks: { login_streak: number; help_streak_current: number; help_streak_longest: number }
  consistency_note: string
  scoring_tips: string[]
}

// ---- badges ----
export interface Badge {
  id: number
  name: string
  description: string
  icon: string
  category: string
  rarity: string
}
export interface EarnedBadge extends Badge {
  earned_at: string
  is_featured: boolean
}
export interface CatalogBadge extends Badge {
  awarded_count: number
  has_earned: boolean
  earned_at: string | null
}
export interface MyBadges {
  badges: EarnedBadge[]
  featured: EarnedBadge[]
  by_rarity: Record<string, EarnedBadge[]>
  total_earned: number
}
export interface BadgeCatalog {
  badges: CatalogBadge[]
  by_category: Record<string, CatalogBadge[]>
  earned: number
  total: number
}
export interface BadgeProgress {
  progress: { badge: Badge; progress: { current: number; required: number; remaining: number; percentage: number; type: string } }[]
  total_unearned: number
}
export interface BadgeDetails {
  badge: Badge & { awarded_count: number; criteria: Record<string, unknown> | null }
  has_earned: boolean
  earned_at: string | null
  is_featured: boolean
  progress: { current: number; required: number; remaining: number; percentage: number; type: string } | null
  recent_earners: { name: string; username: string | null; avatar: string | null; earned_at: string }[]
}
export interface TopEarner {
  rank: number
  is_you: boolean
  user: PersonRef
  reputation: { points: number; level: LevelRef }
  stats: { total_badges: number; total_helpful: number }
}
export interface NewBadges {
  badges?: { name: string; icon: string; rarity: string }[]
}

// ---- reputation ----
export interface MyReputation {
  reputation: {
    points: number
    level: { name: string; icon: string; min: number; max: number; current_percent: number }
    next_level: { name: string; icon: string; min_points: number; points_needed: number; progress_percentage: number; level_range: number } | null
    rank: { global: number; percentile: number; total_users: number }
  }
  recent_changes: { action: string; points_change: number; created_at: string; related_type: string | null; related_id: number | null; reputation_after: number }[]
}
export interface ReputationLevels {
  levels: { name: string; icon: string; min: number; max: number }[]
  actions: { key: string; points: number; description: string }[]
}
export interface ReputationHistory {
  history: { id: number; action: string; points_change: number; created_at: string; related_type: string | null; related_id: number | null; reputation_before: number; reputation_after: number }[]
  pagination: { page: number; pages: number; per_page: number; total: number }
  summary: { current_reputation: number; total_gained: number; total_lost: number; net_change: number }
}

// ---- analytics ----
export interface AnalyticsOverview {
  current_stats: { login_streak: number; reputation_level: string; total_helpful: number; total_posts: number; total_reputation: number }
  hero_stats: { activity_level: { level: string; emoji: string; color?: string }; department_rank: number | null; helpful_count: number; weekly_views: number; reputation_change: number }
  quick_facts: { class_level: string | null; department: string | null; days_active: number; joined_at: string }
}
export interface Engagement {
  posts: { total_created: number; total_views: number; total_likes: number; total_comments: number; avg_views_per_post: number; avg_likes_per_post: number; engagement_rate: number; best_post: { id: number; title: string; views: number; likes: number; comments: number } | null }
  comments: { total_created: number; total_likes: number; marked_helpful: number; marked_solution: number }
  threads: { created: number; joined: number; messages_sent: number }
}
export interface HeatmapDay { date: string; level: number; score: number; posts: number; comments: number }
export interface Heatmap {
  heatmap: HeatmapDay[]
  summary: { active_days: number; total_days: number; total_score: number; avg_daily_score: number; current_streak: number; best_day: HeatmapDay | null }
}
export interface Comparison {
  your_stats: { posts: number; helpful: number; connections: number; reputation: number }
  average_stats: { posts: number; helpful: number; connections: number; reputation: number | string }
  comparison: Record<'posts' | 'helpful' | 'connections' | 'reputation', { multiplier: number | string; status: string }>
}
export interface Impact {
  impact: {
    people_reached: number; questions_answered: number; questions_solved: number;
    resources_shared: number; times_bookmarked: number; total_helpful: number; active_connections: number
  }
  impact_score: number
}
export interface Insights {
  insights: { type: string; icon: string; title: string; message: string; actionable: string }[]
  generated_at: string
}
export interface WeeklySummary {
  period: string
  message: string
  summary: { posts_created: number; new_connections: number; badges_earned: number; reputation_earned: number }
}
export interface PostAnalytics {
  post: { id: number; title: string; posted_at: string }
  metrics: { views: number; reactions: number; comments: number; bookmarks: number; engagement_rate: number }
  reactions: Record<string, number>
  timeline: { date: string; views?: number; reactions?: number; comments?: number }[]
}
export type ExportType = 'overview' | 'activity' | 'reputation' | 'posts'
export interface ExportData {
  export_type: ExportType
  /** The server caps one export; `true` means older rows were left out. */
  truncated: boolean
  generated_at: string
  records: Record<string, string | number | boolean | null>[]
}
