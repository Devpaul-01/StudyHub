# Agent B backend gaps

Things the Collaboration & Messaging screens need that the backend does not provide. Each entry
says what was expected, what ships instead, and which screen is affected.

## 1. No per-user connection status

- **Needed by:** `ConnectButton({ userId })` (`features/connections/public.ts`), embedded on post
  cards (Agent A) and profiles (Agent C).
- **Expected:** `GET /student/connections/status/<user_id>` returning
  `{ state: "none" | "pending_sent" | "pending_received" | "connected" | "blocked", request_id? }`,
  or a batch form `POST /student/connections/status` with `{ user_ids: [...] }`.
- **What ships instead:** the button derives its state from four existing list routes
  (`connections/list`, `requests/received`, `requests/sent`, `blocked/list`), cached once and
  shared by every button on screen. Two costs: the payloads are heavy (health scores, onboarding
  previews) for what is a one-word answer, and each route caps a page at 200 rows, so a user
  beyond that reads as "none" until the server resolves the duplicate on send
  (`send_connection_request` is idempotent and answers `already_connected` / `pending`).
- **Related:** post payloads already carry `connection_status` for the author
  (`routes/student/posts/crud.py`), so the data exists server-side; a lightweight status route would
  also let cards skip the four lists.

## 2. "Pending received requests" badge is really "unseen"

- **Needed by:** the Connections nav badge ("pending received requests").
- **What exists:** `GET /student/connections/unseen/received` counts pending requests the receiver
  has not yet seen; it clears when `POST /student/connections/mark-received-seen` is called.
  There is no cheap count of *all* pending received requests (`requests/received` returns full rows).
- **What ships instead:** the badge uses the unseen count, which matches the backend's own intent
  (its docstring calls it the badge source). A request stays pending after it is seen, so the badge
  clears when the Requests tab is opened and the request remains in the list.
- **Ask:** confirm unseen is the intended badge. If the product wants "all pending", add
  `GET /student/connections/requests/received/count`.

## 3. Push notifications: one FCM token per user

- **Needed by:** the push opt-in (`features/notifications`, `public/firebase-messaging-sw.js`).
- **What exists:** `POST/DELETE /student/profile/fcm-token` stores a single `User.fcm_token`, and
  saving a token clears it from any other account. There is no route to read whether this device is
  registered.
- **Effect:** turning push on from a second device silently moves pushes to that device, and turning
  it off on one device turns it off everywhere. The UI remembers "on" per person per browser in
  `localStorage` because it cannot ask the server.
- **Ask:** a per-device token table (`user_id`, `token`, `created_at`) with `GET` to list this user's
  devices, and `DELETE` taking the token to remove only that one.

## 4. No GET for notification settings

- **What exists:** `GET /student/profile/notifications/settings` was removed (audit NOTIF-20); the two
  live settings (`enable_notification`, `enable_notification_sound`) come back on `GET .../all`.
- **What ships instead:** the settings page asks `.../all?limit=1` and reads the two flags.
- **Ask:** none required; a dedicated `GET` would save fetching a row.

## 5. Presence is not pushed

- **Needed by:** the online dot in the inbox and conversation header.
- **What exists:** `partner_online` on `GET /messages/conversations`, and the `get_online_status`
  socket request, but no event when someone comes online or goes offline.
- **What ships instead:** one `get_online_status` request per socket connection; dots refresh on
  reconnect and when the conversation list is refetched. They can lag while the app stays open.
- **Ask:** emit `user_online` / `user_offline` to a user's connections from `handle_connect` /
  `handle_disconnect`.
