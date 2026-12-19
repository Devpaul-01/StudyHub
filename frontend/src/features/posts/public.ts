/**
 * The ONLY file other features may import from `features/posts`.
 * Signatures are stable; the implementations behind them may grow.
 */
export { PostCard, type PostCardProps } from './components/post-card'
export { usePost } from './hooks/use-post'
export { postKeys } from './keys'
export type { PostCardData, PostDetail, PostAuthor, PostType } from './types'
