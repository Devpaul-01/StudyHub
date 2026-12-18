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
