# Agent B backend gaps

All gaps recorded earlier are closed. Kept as a record of what changed and what to know when
deploying.

| # | Gap | Resolution |
|---|---|---|
| 1 | No per-user connection status | `POST /student/connections/status` (up to 100 ids). `ConnectButton` batches every button on screen into one request. A block is reported only to the person who made it. No single-user `GET`: it was removed earlier for having no consumer (audit CON-24). |
| 2 | Badge showed "unseen", not "pending" | `GET /student/connections/requests/received/count` returns `pending` and `unseen`. The badge shows `pending`. |
| 3 | One push token per user | `push_tokens` table, one row per device (10 per account). `GET /profile/fcm-tokens`, `DELETE /profile/fcm-token/<id>` (one) and `DELETE /profile/fcm-token` (all). Pushes go to every device. |
| 4 | No `GET` for notification settings | `GET /profile/notifications/settings` is back and returns only the two live settings. The version removed under audit NOTIF-20 advertised options that never existed. |
| 5 | "Presence is not pushed" | **This entry was wrong.** The server already emits `user_status_changed` on connect and disconnect; the frontend did not listen. It does now, and a backend test pins the event down. |

## Deploying

- **Run migration `d4e8a1c7f203`.** It copies each `users.fcm_token` into `push_tokens`, then
  **drops the column**, so back the database up first. Old code cannot run against the new schema
  and new code needs it, so deploy the two together.
- The migration was exercised up and down on SQLite, **not on PostgreSQL**.
- Downgrading keeps only each user's newest device.

## Behaviour to know

- Logout switches off push for the device named by `push_device_id`. Without one it switches off
  every device of the account (the safe default for older clients).
- If a push reaches some devices and fails on others it is not retried, so nobody receives it
  twice. It is retried only when no device got it.
