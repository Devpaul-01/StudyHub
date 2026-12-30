/**
 * The SPA's URL contract. Every route a feature registers must use a path built here, and every
 * link that crosses a feature boundary (a profile link inside a post, a "message" button on a
 * profile) is built with these helpers instead of importing the other feature's code.
 *
 * Adding or renaming a path is a central-file change: follow the procedure in
 * STUDYHUB_PARALLEL_IMPLEMENTATION_PLAN.md ("Changing a shared file").
 */
const seg = (value: string | number) => encodeURIComponent(String(value))

export const paths = {
  home: '/',
  admin: '/admin',

  // --- Entry & Community (agent A) ---------------------------------------------------------
  login: '/login',
  register: '/register',
  verifyEmail: (token: string) => `/verify-email/${seg(token)}`,
  forgotPassword: '/forgot-password',
  resetPassword: (token: string) => `/reset-password/${seg(token)}`,
  completeRegistration: '/complete-registration',
  onboarding: '/onboarding',
  newPost: '/posts/new',
  myPosts: '/posts/mine',
  post: (postId: number | string) => `/posts/${seg(postId)}`,
  editPost: (postId: number | string) => `/posts/${seg(postId)}/edit`,
  bookmarks: '/bookmarks',
  tags: '/tags',
  tag: (tag: string) => `/tags/${seg(tag)}`,
  search: '/search',

  // --- Collaboration & Messaging (agent B) ---------------------------------------------------
  connections: '/connections',
  helpRequest: (requestId: number | string) => `/connections/help/${seg(requestId)}`,
  threads: '/threads',
  newThread: '/threads/new',
  thread: (threadId: number | string) => `/threads/${seg(threadId)}`,
  threadSettings: (threadId: number | string) => `/threads/${seg(threadId)}/settings`,
  messages: '/messages',
  conversation: (partnerId: number | string) => `/messages/${seg(partnerId)}`,
  notifications: '/notifications',
  notificationSettings: '/notifications/settings',

  // --- Growth & AI (agent C) ---------------------------------------------------------------
  profile: (username: string) => `/u/${seg(username)}`,
  myProfile: '/profile',
  settings: '/settings',
  homework: '/homework',
  activity: '/activity',
  learnora: '/learnora',
  learnoraConversation: (conversationId: number | string) => `/learnora/${seg(conversationId)}`,
  leaderboard: '/leaderboard',
  badges: '/badges',
  reputation: '/reputation',
  analytics: '/analytics',
} as const

/** Route patterns for `<Route path>` declarations, kept next to the builders so they cannot drift. */
export const patterns = {
  verifyEmail: '/verify-email/:token',
  resetPassword: '/reset-password/:token',
  post: '/posts/:postId',
  editPost: '/posts/:postId/edit',
  tag: '/tags/:tag',
  helpRequest: '/connections/help/:requestId',
  thread: '/threads/:threadId',
  threadSettings: '/threads/:threadId/settings',
  conversation: '/messages/:partnerId',
  profile: '/u/:username',
  learnoraConversation: '/learnora/:conversationId',
} as const
