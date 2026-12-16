/**
 * Query-key factory. Every feature declares its keys once with `createQueryKeys('posts')` and
 * uses them for both `useQuery` and invalidation, so the two can never drift apart.
 *
 *     export const postKeys = createQueryKeys('posts')
 *     useQuery({ queryKey: postKeys.detail(id), … })
 *     queryClient.invalidateQueries({ queryKey: postKeys.lists() })   // every feed/list variant
 */
export function createQueryKeys<TScope extends string>(scope: TScope) {
  return {
    all: [scope] as const,
    lists: () => [scope, 'list'] as const,
    list: <TFilters extends object>(filters?: TFilters) => [scope, 'list', filters ?? {}] as const,
    details: () => [scope, 'detail'] as const,
    detail: (id: string | number) => [scope, 'detail', String(id)] as const,
    /** Escape hatch for sub-resources: `keys.sub('comments', postId)`. */
    sub: (name: string, ...parts: (string | number | object)[]) => [scope, name, ...parts] as const,
  }
}
