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
