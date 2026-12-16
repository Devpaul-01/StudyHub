import { generatePath, Navigate, useLocation, useParams } from 'react-router'

/** Redirect an old URL to its new home, carrying path params, query string and hash across. */
export function LegacyRedirect({ to }: { to: string }) {
  const params = useParams()
  const { search, hash } = useLocation()
  return <Navigate to={`${generatePath(to, params)}${search}${hash}`} replace />
}
