# Agent C: backend gaps and backend changes

## Missing endpoints (controls hidden, nothing invented)

| Need | State | What the UI does |
|---|---|---|
| Change password | No endpoint (only forgot/reset by email token) | No control. Settings has no "Security" section. |
| Change email | No endpoint | No control. |
| Delete account | No endpoint | No control. |
| Notification settings | `POST /student/notifications/settings` is write-only; only two values come back, on `GET /student/notifications/all` | Not built by Agent C. It belongs to the notifications settings screen (Agent B). A write-only form cannot show current values. |

## Backend changes made on this branch (additive, tested)

| Change | Why | Test |
|---|---|---|
| `GET /student/profile/<username>` now returns `is_pinned` on each `recent_posts` item | Without it the profile cannot show whether a post is pinned, so Pin/Unpin cannot be labelled correctly | `tests/integration/test_profile_view.py` |
| `GET /student/profile/me/data` now returns `connection_settings: { enable_sound }` | `POST /student/connections/settings` had no read counterpart, so the toggle could not show its current state | `tests/integration/test_profile_view.py` |

| `POST`/`PUT /student/assignments` accept ISO dates ending in `Z` | A `Z` date became timezone-aware and failed the comparison with naive `utcnow()`, so every browser-produced due date returned "Failed to create assignment" | `tests/integration/test_assignment_dates.py` |
| `GET /student/homework/stats/charts` counts `mindblown` reactions | `give-feedback` stores `mindblown` but the chart only knew `mind_blown`, so the Mind Blown bar was always 0 | `tests/integration/test_homework_chart_reactions.py` |

| `GET /student/analytics/insights` works on PostgreSQL | It used SQLite-only `strftime('%w')` and `julianday()`, so it returned 400 "Failed to generate insights" for every user in production. Both are now computed in Python | `tests/integration/test_analytics_routes.py` (also run against the local PostgreSQL) |

## Observations, not changed

- `class_level` is validated against `100 Level` … `500 Level` on write, but seeded and older accounts hold values like `300L`. The settings form keeps an unknown stored value selectable and only sends `class_level` when it was edited.
- `PUT /student/profile/academic-info` does not accept `class_level` or `department` even though `GET` returns them. They are edited through `PATCH /student/profile/update` instead.
- Avatar upload goes to Cloudinary. It was exercised against a mocked endpoint in tests, not against real storage, because Cloudinary is not configured in the local backend.
- Private-profile payloads omit `pinned` counts and engagement numbers, so the private view shows titles only.
- `POST /student/homework/<id>/offer-help` reads an optional `message` but never stores or sends it, so the offer form has no message field.
- `PUT /student/assignments/<id>` stores any `status` string without checking it. The UI only sends `not_started`, `in_progress` or `completed`.
- `POST .../give-feedback` accepts empty feedback text and has no length limit.
- Assignment `resources` (`{url, type}` items) are accepted by the API; the form does not edit them yet.
- Activity `data` differs per `type` and is only documented in the code that records it, so unknown types fall back to "was active".

## Learnora

- `POST /student/learnora/api/upload/attachment` is for **post** attachments (Cloudinary, 10 MB), used before creating a post. It is not part of the chat. Chat files travel inside `POST /api/chat` as multipart, so the chat sends them through `api.stream` with a `FormData` body, not `api.upload`. The upload route is left for Agent A's post composer.
- The chat route reads every multipart **key** in `request.files` as one attachment (`for key in files`), so each file needs its own field name. Learnora sends `file_0` … `file_4`. Repeating one name would silently send only the first file.
- `done.quota` and `GET /api/stats` agree, so the "messages left today" badge is refreshed from the stream's last event and then from `stats`.
- A turn that produces no text is removed by the server (user turn deleted, quota refunded, attachments discarded). Retry therefore resends the original message and files. A turn with partial text is stored with `is_complete: false`, which Continue (`is_continue=true`) resumes. Both were read from `_persist_assistant_turn` and confirmed for the no-provider case against the local backend.
- The streaming path itself (`start`, `content`, `error`, `done` events) could not be run here because no AI provider key is configured locally; it is covered by mocked SSE tests only. Locally the route answers `503 provider_unavailable` before streaming, which the UI shows with a Try again button.
- Replies are plain text with fenced code blocks. There is no Markdown parser in the repo, and adding one is a central dependency decision, so tables, lists and bold are shown as typed.
- `GET /api/stats` is restricted to `student`, `admin` and `system` roles.

## Progress (leaderboard, badges, reputation, analytics)

- `GET /student/leaderboard/rising` and `GET /student/reputation/rising-stars` return the same data; the leaderboard screen uses the first.
- `GET /student/leaderboard/me` returns `nearby_users` with `score: 0` for the signed-in user while the same user has a non-zero score elsewhere on the board. The screen uses `/leaderboard/nearby` for the "Around you" list instead.
- Leaderboard ranks are shared on ties, so two students can both be `#1`. The table shows the rank as sent.
- `rank_change` is only sent on the all-time, all-department board, and is positive when the student moved up. The table hides the column elsewhere.
- `GET /student/analytics/export` returns JSON records (`export_type`, `records`), as its docstring says; the CSV is built in the browser, with formula-looking text prefixed by an apostrophe so a spreadsheet does not run it.
- `GET /student/analytics/post/<id>` returns an empty `timeline` for posts with no recorded views, so there is no per-post chart yet, only the totals.
- `GET /student/leaderboard/me`, `/rank-history` and the rising lists are cached for several minutes, so a new point total can take that long to show on the board.
- Hex colours in level payloads (`color`) are ignored; the UI only uses design tokens.
- `POST /student/leaderboard/snapshot` is staff-only and has no UI, as instructed.

## Found by the end-to-end tests

- Saving academic info or the study schedule needs an `OnboardingDetails` row. An account without one gets 400 "Academic profile not found". Every normal registration creates it.
- "Started homework" activity is recorded when an assignment is created with `share_for_help`, not by the `start_working` quick action.
- The chat route wraps the person's text as `**Question:** …` before sending it to the model.
- After a client aborts a chat stream, the partial reply is saved only once the server next tries to write, so the client re-reads the conversation a few times after Stop.
