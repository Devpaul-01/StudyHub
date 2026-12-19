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

## Observations, not changed

- `class_level` is validated against `100 Level` … `500 Level` on write, but seeded and older accounts hold values like `300L`. The settings form keeps an unknown stored value selectable and only sends `class_level` when it was edited.
- `PUT /student/profile/academic-info` does not accept `class_level` or `department` even though `GET` returns them. They are edited through `PATCH /student/profile/update` instead.
- Avatar upload goes to Cloudinary. It was exercised against a mocked endpoint in tests, not against real storage, because Cloudinary is not configured in the local backend.
- Private-profile payloads omit `pinned` counts and engagement numbers, so the private view shows titles only.
