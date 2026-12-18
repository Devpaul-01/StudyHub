/** How the signed-in user relates to another user. */
export type ConnectionState = 'none' | 'pending_sent' | 'pending_received' | 'connected' | 'blocked'

/** The few user fields every connection list returns (routes/student/connections/crud.py). */
export interface ConnectionUser {
  id: number
  username: string
  name: string
  avatar: string | null
}

/** GET /student/connections/list item. */
export interface ConnectionRow {
  /** The connection's id (not the user's). */
  id: number
  user: ConnectionUser
}

/** GET /student/connections/requests/received and /sent item. */
export interface RequestRow {
  request_id: number
  user: ConnectionUser
}

/** GET /student/connections/blocked/list item. */
export type BlockedUser = ConnectionUser

/** Top-level body of the list routes: `data` plus the cursor extras. */
export interface ListBody<TItem> {
  data?: TItem[]
  total?: number
  has_more?: boolean
  next_cursor?: string | null
}

/** POST /student/connections/request/<user_id>. `connection_status` is the server's resolution. */
export interface SendRequestResult {
  connection_id?: number | null
  is_instant?: boolean
  connection_status?: string
}
