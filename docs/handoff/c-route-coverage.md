# Agent C: route coverage (plan section 12) and verification status

86 endpoints in the Agent C table. 75 are called by a screen. The other 11:

| # | Endpoint | Status | Reason |
|---|---|---|---|
| 221 | `GET /student/badges/user-badges/<id>` | Not built | The public profile payload already carries the person's badges. No screen needs a second request. |
| 252 | `GET /student/learnora/` | Redirect | Legacy page. `/student/learnora/` → `/learnora`, declared and tested. |
| 253 | `POST /student/learnora/api/chat` | Built | Called through `api.stream` in `learnora/chat-stream.ts`. |
| 262 | `POST /student/learnora/api/upload/attachment` | Not built | It uploads **post** attachments for the post composer (Agent A). Chat files travel inside the chat POST. |
| 268 | `GET /student/profile/homepage` | Redirect | → `/`. Declared and tested. |
| 271 | `GET /student/profile/me` | Redirect | → `/profile`. Declared and tested. |
| 282 | `GET /student/profile/view/<username>` | Redirect | → `/u/:username`. Declared and tested. |
| 273 | `GET /student/profile/my-posts` | Not built | Plan marks it a duplicate of Agent A's own-posts list. |
| 274 | `GET /student/profile/my-stats` | Not built | Its numbers (posts, engagement, helps, reputation) are all shown by the profile stats and Analytics. |
| 289 | `GET /student/reputation/rising-stars` | Not built | Duplicate of `/leaderboard/rising`, which the leaderboard uses. |
| 290 | `GET /student/reputation/stats` | Not built | Platform totals are shown by `/leaderboard/stats` on the leaderboard. |

Not in the table by design: `POST /student/leaderboard/snapshot` (staff-only), notification settings (write-only, Agent B's screen), change password / change email / delete account (no endpoint).

## Routes

| Route | Screens |
|---|---|
| `/u/:username`, `/profile` | public, private and own profile; pin and unpin |
| `/settings?section=` | profile, picture, academic, skills and goals, schedule, privacy, connections |
| `/homework?tab=&submission=` | my work, help feed, help I've asked for, helping, insights; submission detail |
| `/activity?tab=` | connections feed, campus pulse |
| `/learnora`, `/learnora/:conversationId` | chat with streaming, Stop, Retry, Continue, attachments, conversation actions |
| `/leaderboard?scope=&period=&department=` | everyone, department, connections, my score |
| `/badges?tab=&badge=` | mine, all, in progress, top earners, badge details |
| `/reputation` | level, ladder, ways to earn, history |
| `/analytics?post=` | overview, weekly summary, heatmap, engagement, comparison, impact, insights, CSV export, one post |

## Verified, and how

- `npm run check` (typecheck, lint, 270 tests, build) passes on this branch.
- Backend contracts were read from the code and, for every non-AI endpoint used by profile, settings, Learnora (conversations), progress and analytics, checked against a local backend on PostgreSQL with seeded data.
- Behaviour (forms, optimistic switches, pagination, streaming, abort, retry, errors) is covered by Vitest tests against mocked responses shaped like the real ones.
- Backend fixes carry their own pytest tests: 38 analytics and 115 homework/assignment tests pass.

## Not verified

- **Light and dark mode and 390 px layouts were not looked at in a browser.** No browser was available. Everything uses tokens and responsive utilities, with tables inside `overflow-x-auto`, but nobody has seen the pages rendered.
- **Learnora streaming against a real model.** No provider key is configured locally; the stream is covered by mocked SSE only. Locally the chat answers `503 provider_unavailable`, which the UI handles.
- **Avatar upload to real storage** (Cloudinary is not configured locally).
- **Realtime pieces**: the Activity lists poll every 30 s; no socket event exists for them in the contract.
- **ConnectButton and MessageButton** (Agent B) are picked up automatically if their `public.ts` exists; until then the profile shows plain links. Not tested with the real widgets.
- Cross-feature checks from the "whole app" checklist (merged branches, deployed preview, CSP, screen reader pass) are outside this branch.
