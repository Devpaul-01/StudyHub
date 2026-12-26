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

- `npm run check` (typecheck, lint, 273 unit tests, build).
- `npm run e2e`: 58 Playwright tests against the real backend on PostgreSQL and Redis, plus light and dark phone-layout checks (390 px) of the screens above. See `frontend/e2e/README.md`.
- Backend: 970 unit and 1879 integration tests pass (63 skipped, including the concurrency tests that need `TEST_DATABASE_URL`).
- CI workflow: **not in the repo yet** (the push token could not create workflow files). Once `frontend-tests.yml` is added under `.github/workflows/`, it runs `npm run check` and the e2e suite. Simulated locally with `CI=true`: 63 of 63 passed.

## Not verified

- **A real AI model and real Cloudinary.** The e2e suite uses local stand-ins for both.
- **Desktop layouts** were exercised by the e2e tests but not reviewed visually. No screen-reader pass was done.
- **ConnectButton and MessageButton** (Agent B) are picked up automatically if their `public.ts` exists. Not tested with the real widgets.
- **One intermittent backend test:** `test_one_students_ai_usage_does_not_throttle_another_student` failed once in a full integration run on this branch and passed in the next. The cause was not found.
- Cross-feature checks from the "whole app" checklist need the merged branches.

## Shared files changed (for the merge)

`components/ui/tabs.tsx` (selected tab scrolls into view), `layouts/app-shell.tsx` (full-bleed pages reach the bottom bar), `test/setup.ts` (jsdom stubs), `package.json` and lockfile (`@playwright/test`), `tsconfig.json`, `.gitignore`.

`tests/integration/test_profile_view.py` was overwritten in an early commit on this branch and later restored. Keep the final version, which matches the base branch.
