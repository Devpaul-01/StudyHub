# StudyHub API Reference

This covers the JSON HTTP API served by the Flask backend. It's the human-readable companion to
`openapi.yml` — same endpoints, same behavior, more explanation of the "why" behind each one.

**What's not here:** routes that render HTML templates (login/register pages, onboarding page,
profile page, the thread/learnora app shells, `/demo`, `/features`) — those aren't API calls.
Socket.IO events (thread messaging, presence, typing) also aren't covered in detail; see the
[WebSocket Events](#websocket-events) section at the end and `ARCHITECTURE.md`.

## Conventions

**Base URL** — all paths are relative to the deployed host. There's no `/api/v1` prefix.

**Auth** — two mechanisms, checked in this order by `role_required()`:
1. `Authorization: Bearer <token>` header
2. `access_token` cookie (httponly, set on login/register/OAuth)

The access token is a 30-minute JWT. A `refresh_token` cookie (7 days, httponly, rotating) is used
by `POST /student/refresh-token` to get a new one — see `SECURITY.md` for how reuse detection and
the multi-tab race window work. Routes are marked **Auth: required** or **Auth: none** below;
almost everything under `/student/*` requires it except the handful of pre-auth onboarding/auth
routes noted explicitly.

**Account status** — a valid token is not enough: every route except a few onboarding-related ones
rejects accounts that are not `approved` with **403** `{"code": "registration_incomplete"}`.
Routes marked "pending users allowed" (`/auth/me`, `/users/me`, the onboarding suggestion/connect
routes) also accept verified users who are still registering.

**CSRF** — when `ACCESS_TOKEN_HTTPONLY` is on (the default in production), mutating requests
(POST/PUT/PATCH/DELETE) need an `X-CSRF-Token` header matching the `csrf_token` cookie, enforced
by `student_bp.before_request`. A short list of pre-auth routes (login, register, resend,
password reset, email verification, etc.) is exempt since there's no session to forge yet; the
registration steps (`onboard`, `complete-registration`) are exempt only when no `access_token`
cookie is sent. The check applies whether the access token travels in the cookie or the Bearer
header. If you're calling from a browser with cookies, read `csrf_token` and echo it back.

**Response envelope** — success responses are `{"status": "success", "message": "...", "data": {...}}`
(message is often omitted on GETs). Error responses are `{"status": "error", "message": "..."}`,
sometimes with an `errors` object for field-level validation failures. A few older routes
(`homework_service.py`'s helper listing) use a different `{"success": true/false, ...}` shape —
called out where it applies.

**Pagination** — most list endpoints use page-based pagination (`page`, `per_page` query params,
a `pagination` object with `page`/`per_page`/`total`/`pages`/`has_next`/`has_prev` in the
response). Feed-style endpoints (post feed, homework feed, assignments) use cursor pagination
instead (`cursor` query param, `next_cursor`/`has_more` in the response) since the underlying
data changes too fast for stable page numbers. A handful of endpoints return everything with no
pagination at all — noted per-endpoint.

**Rate limiting** — enforced by Flask-Limiter with a Redis (or in-memory fallback) backend.
Tiers referenced below: `SENSITIVE_AUTH` (5/min per IP — password reset, email verification, resend), `AUTH_ATTEMPT` (20/min per IP — login), `REGISTRATION` (10/min per IP — sign-up and the registration steps), `USERNAME_CHECK` (30/min per IP),
`WRITE_HEAVY` (moderate per-minute limit on creates), `AI_EXPENSIVE` (tighter limit on anything
that calls an LLM), `ADMIN` (admin-only routes), `BURST_OK` (cheap, frequently-polled routes like
auth checks). Exceeding a limit returns `429` with a `Retry-After` header.

**File uploads** — `multipart/form-data` with a single `file` (or `avatar`) field. Images and
documents go through content-based validation (decoding pixel data and re-encoding, not just
trusting the extension/MIME type — see `SECURITY.md` §5) before being pushed to Cloudinary. Other
file types are validated by extension only.

---

## Table of Contents

- [Auth](#auth)
- [Google OAuth](#google-oauth)
- [Onboarding](#onboarding)
- [Profile](#profile)
- [Connections](#connections)
- [Messages](#messages)
- [Threads](#threads)
- [Posts](#posts)
- [Comments](#comments)
- [Bookmarks](#bookmarks)
- [Homework](#homework)
- [Leaderboard](#leaderboard)
- [Reputation](#reputation)
- [Badges](#badges)
- [Analytics](#analytics)
- [Search](#search)
- [Notifications](#notifications)
- [Learnora (AI Assistant)](#learnora-ai-assistant)
- [Admin](#admin)
- [System](#system)
- [WebSocket Events](#websocket-events)

---

## System

### `GET /`
Landing page. Renders HTML, not JSON — listed here only because it's the root path.
**Auth:** none.

### `GET /health`
Uptime-monitoring endpoint. Checks DB connectivity and reports whether this instance runs the
scheduler. Configuration and the scheduled-job list are deliberately not exposed here (they are
behind a login at `/admin/health` and `/admin/scheduler`). Not rate-limited.

**Auth:** none.

**200 response:**
```json
{ "status": "healthy", "database": "connected", "scheduler": { "running": true } }
```
Returns `500` with `"status": "unhealthy", "database": "disconnected"` if the DB check fails.

### `GET /robots.txt`
Plain-text robots directives. **Auth:** none.

### `POST /api/track-visit`
*(Audit addition — this endpoint existed and was reachable but was missing from this reference.)*
Public, unauthenticated visitor logging — fired from `index.html` on page load, before any login.
Upserts a row in `visitor_logs` keyed by IP address: first visit inserts a row, a repeat visit from
the same IP bumps `visit_count`/`last_seen_at` instead of duplicating. **Auth:** none.
**Rate limit:** `BURST_OK` (60/minute, keyed by IP) — this endpoint had no rate limiting at all
until the same audit pass that added this doc entry; see its docstring in `app.py` for why
`BURST_OK` was chosen over `WRITE_HEAVY` for this specific case.
Returns `{"status": "success"}` (200) or `{"status": "error", "message": "Could not log visit"}`
(500) if the insert fails.

---

## Google OAuth

### `GET /google/start`
Redirects to Google's OAuth consent screen. Meant for full-page browser navigation, not an AJAX
call. **Auth:** none.

**Response:** `302` redirect to Google.

### `GET /google/callback`
Handles the redirect back from Google. Looks the account up by Google's `sub` claim, not just
email — this matters because it means a Google account can't silently take over an existing
password-based account that happens to share an email (see `SECURITY.md` §1.2). Depending on
account state, redirects to:
- the app homepage, with auth cookies set (existing, approved account)
- `/student/onboard/<email>` (new account, needs onboarding)
- `/student/complete-registration?email=<email>` (needs to pick username/password)
- back to login with `?error=...` on failure: `oauth_failed`, `email_not_verified` (Google has not
  verified the address), `account_exists_use_password` (a password-created account exists for that
  email), `account_inactive` (suspended or otherwise not allowed to sign in)

**Auth:** none. **Response:** always a `302`, never JSON.

### `GET /student/google_temp_info`
Reads back the email/name captured in the server-side session mid-OAuth-flow, before any JWT
exists. Returns `null` values once the Google proof is older than 30 minutes.

**Auth:** none.

**200 response:**
```json
{ "status": "success", "email": "jane.doe@example.edu", "name": "Jane Doe" }
```

### `POST /student/clear-session`
Clears the pending `google_email`/`google_name`/`google_id` session keys. CSRF-exempt (no cookie
auth exists at this point).

**Auth:** none. **200 response:** `{"status": "success", "message": "..."}`

---

## Auth

### `GET /student/users/me`
Returns the current user with a larger field set than `/student/auth/me` — includes email,
role, status, verification flag, streaks, post/helpful counts. Note: this route is registered in
the source as `users/me` without a leading slash; it resolves to `/student/users/me` in practice.

**Auth:** required. Also open to verified users who are still registering (pending status).

**200 response:**
```json
{
  "status": "success",
  "data": {
    "user": {
      "id": 42, "username": "janedoe", "email": "jane.doe@example.edu",
      "name": "Jane Doe", "avatar": "https://res.cloudinary.com/.../avatar.jpg",
      "bio": "CS junior, into ML", "reputation": 340, "reputation_level": "Contributor",
      "role": "student", "status": "approved", "email_verified": true,
      "joined_at": "2026-01-15T10:00:00Z", "last_active": "2026-09-20T08:12:00Z",
      "login_streak": 12, "total_posts": 8, "total_helpful": 21, "in_study_session": false
    }
  }
}
```

### `GET /student/auth/me`
Minimal current-user lookup — id/name/username/avatar only. Cheaper than `/users/me` for UI
elements that just need to render an avatar/name.

**Auth:** required.

### `POST /student/register`
Starts a registration with a name and an email address and emails a verification link (valid 5
hours).

The answer is **identical** for a new address, an address whose registration was never finished,
and an address that already has an active account (no account enumeration). Signing up again with
an unfinished registration sends a **fresh link** and the earlier ones stop working; an active
account receives nothing. If the email cannot be queued the request fails with **503** and the
account is not stranded — signing up again sends a new link. The client-supplied
`google_verified` flag no longer exists (Google sign-up goes through `/google/start`).

**Auth:** none. **Rate limit:** `REGISTRATION` (10/min per IP) plus 5 per hour per email.
**CSRF:** exempt.

**Request:**
```json
{ "full_name": "Jane Doe", "email": "jane.doe@example.edu" }
```

**200 response:**
```json
{
  "status": "success",
  "message": "Check your email for the next step. If you already have an account, sign in or reset your password instead."
}
```

**400** — missing/non-string fields, invalid email, name over 100 or email over 120 characters.
**429** — too many attempts for this email. **503** — the email could not be queued.

### `POST /student/resend-verification`
Sends a new verification/resume link to a registration that was started but not finished (pending
status). Same answer whether or not the address is known.

**Auth:** none. **Rate limit:** `SENSITIVE_AUTH` (5/min per IP) plus 3 per hour per email.
**CSRF:** exempt.

**Request:** `{ "email": "jane.doe@example.edu" }` — **200** `"If that email is waiting to be
verified, we've sent a new link."`; **400** invalid email; **429** per-email limit.

### `POST /student/login`
**Auth:** none. **Rate limit:** `AUTH_ATTEMPT` (20/min per IP) plus a per-account counter (10
failed attempts per 15 minutes, reset on success). **CSRF:** exempt.

**Request:**
```json
{ "username_or_email": "janedoe", "password": "correcthorsebatterystaple" }
```

**200 response:** sets `access_token`/`refresh_token` cookies, returns user summary + `redirect`
+ `login_streak`. For a verified user who is still registering (for example someone who reset
their password before choosing a username) the response signs them in and `redirect` is
`/student/complete-registration?email=...`.

**400** — `Invalid credentials` for an unknown account, a wrong password **and** an account that
has no password yet (indistinguishable on purpose). Only after the password was proven can the
answer be `Please verify your email before logging in.` or `Your account is not active.`
**429** — too many sign-in attempts for this account.

### `POST /student/validate-user`
Requests a password reset. If the account exists and its email is verified, a single-use reset
link (valid **1 hour**) is emailed; a registration whose email was never verified gets a
verification link instead. Earlier unused reset links stop working.

The answer is the same for known and unknown accounts.

**Auth:** none. **Rate limit:** `SENSITIVE_AUTH` plus 3 per hour per account. **CSRF:** exempt.

**Request:** `{ "data": "janedoe" }` (email or username)

**200** — `"If an account exists for that email or username, a password reset link has been sent."`
**400** — value missing or not text. **429** — too many requests for this account.

### `POST /student/verify-reset/{token}`
Checks whether a reset token is still valid, without consuming it — a read-only peek so the
frontend can show "invalid link" before the user starts typing a new password (see `SECURITY.md`
§1.4 for why this is deliberately non-consuming).

**Auth:** none. **Rate limit:** `SENSITIVE_AUTH`. **CSRF:** exempt.

**400** — token invalid, expired, or already used.

### `POST /student/set-password`
Consumes the reset token, sets a new password and **revokes every refresh token of the user** — all
in one transaction. If anything fails (for example an unverified account) the token stays usable;
two simultaneous requests cannot both succeed. Earlier/other reset links of the user stop working.

**Auth:** none. **Rate limit:** `SENSITIVE_AUTH`. **CSRF:** exempt.

**Request:**
```json
{ "token": "<token from the emailed link>", "password": "newpassword123", "confirm_password": "newpassword123" }
```

**400** — token invalid/expired/used, passwords don't match, or password under 6 characters.

### `POST /student/verify-email/{token}`
Consumes an email-verification token atomically, marks the email verified, auto-logs the user in
(sets auth cookies) and points them at onboarding. Works for a new registration and as the
"resume" link for a verified-but-unfinished one.

A link that was already used gets a friendly "already verified" 200 only in the browser that is
signed in as that user; anyone else gets **400** with `data.already_verified = true` and
`data.login_url`, telling them to sign in or request a new link.

**Auth:** none. **Rate limit:** `SENSITIVE_AUTH`. **CSRF:** exempt.

**400** — token invalid/expired, or already used (see above).

### `POST /student/check-username`
**Auth:** none. **Rate limit:** `USERNAME_CHECK` (30/min per IP).

**Request:** `{ "username": "janedoe2" }` — must match `^[a-z0-9]{3,20}$`.

**400** — missing, not text, wrong format, or already taken (`Username taken`). **429** — rate limited.

### `POST /student/complete-registration`
Final step: choose a username + password. Only for users who are still registering (verified
email, pending status) — **approved accounts get 409**, so this route can never overwrite an
existing account's credentials. Onboarding is optional; it is not required first. On success the
account becomes `approved` and fresh auth cookies are issued.

The caller must prove ownership of `email`: an `access_token` cookie belonging to that user (then
the normal CSRF header is required), or a Google session for that email created in the last 30
minutes (no CSRF cookie exists yet in that case). Bodies must be `application/json`.

**Auth:** proof of email ownership (above). **Rate limit:** `REGISTRATION`.
**CSRF:** required when an `access_token` cookie is present; exempt only for the cookie-less Google case.

**Request:**
```json
{
  "email": "jane.doe@example.edu",
  "username": "janedoe", "password": "correcthorsebatterystaple",
  "confirm_password": "correcthorsebatterystaple"
}
```

**401** — caller doesn't own this email. **403** — email not verified or account not allowed.
**409** — registration already complete. **400** — missing/non-string fields, password issues
(min 6), invalid or taken username (a lost race on the unique constraint is also reported as taken).
**404** — user not found.

### `POST /student/refresh-token`
Reads the `refresh_token` cookie, validates and rotates it, sets a fresh `access_token` cookie
(and usually a fresh `refresh_token` too — see `SECURITY.md` §1.3 for the 10-second multi-tab
grace window where the old refresh token is still honored once). If reuse of an already-rotated
token is detected, the *entire token family* is revoked and all auth cookies are cleared — this
is the tell for a stolen refresh token being replayed.

**Auth:** none (uses the refresh cookie, not the access token). **Rate limit:** `BURST_OK` (60/min per IP).
**CSRF:** *(audit correction — this was previously, incorrectly, marked exempt)* **required.**
`/student/refresh-token` is deliberately **not** in `CSRF_EXEMPT_PATHS`
(`routes/student/__init__.py`): the `csrf_token` cookie is reissued alongside `access_token` on
the same lifetime, so it's expected to still be valid whenever a refresh is needed, and protecting
this endpoint too is strictly safer with no real downside once that's true. Send the current
`X-CSRF-Token` header (read from the `csrf_token` cookie) the same as any other mutating request.

Rotation is atomic: two requests with the same token cannot both rotate it. The account is checked
before rotating, so a rejected account does not lose its token. Approved accounts and users who
are still registering with a verified email may refresh.

**400** — no refresh cookie, expired/invalid token, reuse detected, or account not allowed (the
auth cookies are cleared in these cases).

### `GET /student/verify-auth`
Cheap check of whether the current access token is still valid. Doesn't require a valid token to
call — always returns a body, with `authenticated: true/false`.

**Auth:** none required to call (but tells you if you have one). **Rate limit:** `BURST_OK`.

**401 response includes `should_refresh: true`** when the access token is expired but the client
should try `/student/refresh-token` before giving up.

### `POST /student/logout`
Disconnects any live WebSocket session, revokes the whole refresh-token family, clears all three
auth cookies. Each step is best-effort — one failing doesn't block the others.
**Auth:** none required — it reads the `access_token` cookie if present, so logging out with an
expired session still clears the cookies.

**Auth:** required. **Rate limit:** `BURST_OK`. **CSRF:** required (not in `CSRF_EXEMPT_PATHS`).

---

## Onboarding

Optional questionnaire plus suggested people to connect with. The two steps are authenticated
differently because the user may not hold a JWT yet when they start.

### `POST /student/onboard/{email}` (page: `GET /student/onboard/{email}`)
Saves department/class/subjects/study-schedule/etc.

**Auth:** proof of email ownership — an `access_token` cookie for that user or a Google session
for the email from the last 30 minutes (emails compared case-insensitively). **Rate limit:**
`REGISTRATION`. **CSRF:** required when an `access_token` cookie is present.

Behaviour depends on the account:
* still registering (`pending_onboarding` / `pending_verification`, verified email): saves the
  answers, moves `pending_onboarding` → `pending_verification`, issues session cookies, clears the
  Google proof. `data.redirect` is `/student/complete-registration?email=<email>`.
* `approved`: updates the preferences only — **no status change, no new tokens**.
* unverified email: **403**. Suspended or otherwise inactive: **403**.

**Request** (everything optional; values are validated):
```json
{
  "name": "Jane Doe", "department": "Computer Science", "class_level": "200 Level",
  "subjects": ["Data Structures", "Linear Algebra"],
  "learning_style": "visual",
  "study_preferences": ["group-study", "morning-study"],
  "help_subjects": ["Python", "Statistics"],
  "strong_subjects": ["Algorithms"],
  "study_schedule": { "Monday": ["evening"], "Wednesday": ["afternoon", "evening"] },
  "session_length": "1-hour"
}
```

Validation: `class_level` ∈ `100 Level … 500 Level`; `learning_style` ∈ `visual | auditory |
kinesthetic | reading`; `study_preferences` ⊆ `group-study | morning-study |
explaining-concepts | practical-projects`; `session_length` ∈ `30-minutes | 1-hour | 1.5-hours |
2-hours`; schedule keys are weekday names with slots from `morning | afternoon | evening`;
subject lists hold at most 30 text items of at most 100 characters (duplicates removed);
`name`/`department` are text of at most 100 characters (`department` stays free text).

**400** — invalid values: `{ "status": "error", "message": "<first problem>", "errors": { "<field>": "<problem>" } }`.
**401** — caller doesn't own this email. **404** — user not found.

### `GET /student/connections/onboarding/suggestions`
Suggested people for the signed-in user (verified, still-registering users included), scored from
their onboarding answers against a candidate pool bounded to 300 approved users that the user has
no connection row with. Returns up to 10 matches, each `{ user, match_score, reasons }`. When
nothing scores, up to 6 active members are returned with `match_score: null` (no invented score).

**Auth:** required (pending users with a verified email allowed). **Rate limit:** `WRITE_HEAVY` per user.

### `POST /student/connections/onboarding/connect/{target_user_id}`
Sends **one pending connection request** (the other person must accept). If that person already
asked you, their request is accepted instead. Existing rows — blocked, rejected, pending, accepted
— are never changed.

**Auth:** required (as above). **Rate limit:** `WRITE_HEAVY`. **201** — request sent / accepted.
**200** — already connected or already requested. **403** — not available (blocked/rejected).
**404** — user not found or not approved. **400** — yourself.

### `POST /student/connections/onboarding/connect-all`
**Request:** `{ "ids": [12, 45, 88] }` — at most 25 positive integers (duplicates and your own id
are dropped). Returns `{ sent: [...], accepted: [...], skipped: [{ id, reason }], requested_count }`
with reasons `not_found`, `already_connected`, `already_requested`, `unavailable`.

**Auth:** required (as above). **Rate limit:** `WRITE_HEAVY`. **400** — not a list of positive
integers, more than 25, or a non-object body.

> The earlier unauthenticated routes (`/student/onboard/suggestions-by-email/{email}`,
> `/student/onboard/suggestions/{token}`, `/student/onboard/request-all/{identifier}`,
> `/student/connections/suggestions-by-email/{email}`, `/student/connections/onboard-connect/...`,
> `/student/connections/onboard-connect-all/{email}`) were **removed**.

---

## Profile

### `GET /student/profile/me/data`
Your own profile summary: identity, department/class, reputation, `login_streak`, `stats`
(`total_posts` is a live count, `total_helpful`, `connections_count`), `skills` and
`learning_goals`. Academic details come from `GET /profile/academic-info`. **Auth:** required.

### `GET /student/profile/my-posts`
Your own posts. **Auth:** required.

**Query:** `type` — `all` | `pinned` | `questions` | `resources` | `discussions` (default `all`)

Capped at 30 results, no pagination.

### `GET /student/profile/my-stats`
Detailed stats breakdown (posts, engagement, threads, help, connections, reputation) for the
Stats tab. **Auth:** required.

### `GET /student/profile/academic-info`
Your onboarding academic details. **Auth:** required.

### `PUT /student/profile/academic-info`
**Auth:** required.

**Request:**
```json
{
  "subjects": ["Data Structures"], "strong_subjects": ["Algorithms"],
  "help_subjects": ["Python"], "learning_style": "Visual learner",
  "study_preferences": ["Evening sessions"]
}
```
Only the keys you send are changed, and the rules are the onboarding questionnaire's. `subjects`,
`strong_subjects` and `help_subjects` are lists of plain-text strings (at most 30 items of 100
characters each, no `<` or `>`; items are trimmed and de-duplicated case-insensitively).
`study_preferences` items must be `group-study`, `morning-study`, `explaining-concepts` or
`practical-projects`. `learning_style` must be `visual`, `auditory`, `kinesthetic` or `reading` (send
`""` or `null` to clear it). A list over the limit or any other value returns `400`; nothing is
silently cut.

### `POST /student/profile/avatar/upload`
`multipart/form-data`, field `avatar`. Image is decoded and re-encoded server-side before upload
(not just extension-checked — see `SECURITY.md` §5), shrunk so its longest side is at most 512 px
and rejected if it has more than 25 million pixels. Allowed: jpg/jpeg/png/gif/webp (animated GIFs
keep only their first frame).

**Auth:** required. **400** on missing file, wrong type, too many pixels, or failed content
validation. **502** if the storage provider fails (the provider's message is logged, not returned).

### `DELETE /student/profile/avatar`
Clears your avatar and deletes the stored image (best effort - the request succeeds even if the
storage provider cannot be reached). **Auth:** required.

### `GET /student/profile/view/{username}`
HTML shell for the public profile page (no user data; the page then calls
`GET /student/profile/{username}`). Served without a session; the page's first API call sends
logged-out visitors to the login screen.

### `GET /student/profile/me`
Serves the HTML app shell opened on the profile tab (the JSON data comes from
`GET /student/profile/me/data`). There is no JSON `POST` on this path.

### `POST /student/profile/fcm-token` / `DELETE /student/profile/fcm-token`
Register or clear this device's push-notification (FCM) token. Body for POST: `{"token": "..."}`
(max 500 characters). One token per account, and a token belongs to one account: saving it detaches
it from any other account that held it. It is also cleared when the account logs out.

**Auth:** required. **400** if the token is missing or too long.

### `GET /student/profile/visibility-settings` / `POST /student/profile/visibility-settings`
Privacy toggles: `set_profile_private` (default `false`), `show_active_status` and
`show_in_activity_feed` (default `true`). All values must be real booleans. `POST` is a partial
update: only the keys you send are changed. Unknown keys and non-boolean values return `400`.
(`set_dark_mode` and `send_weekly_notification` were removed; older clients that still send them
are ignored, not rejected.) **Auth:** required.

### `GET /student/profile/{username}`
View a profile. Response shape depends on the owner's privacy setting and your relationship:
`data.type: "private"` returns a minimal object (id/username/name/avatar/department/class/pinned
posts) to viewers who are not connected to a private profile; `data.type: "public"` returns the
full stats/badges/posts/threads breakdown. Owners and accepted connections always get `"public"`
(`data.is_own_profile` tells you which). `last_active` and `login_streak` are `null` when the owner
turned off "show when I'm active" (owners still see their own). `stats` contains `total_posts`,
`total_comments`, `total_threads` and `total_helpful`.

**Auth:** required. **404** if the user or profile doesn't exist, or if either user has blocked
the other (the response is identical so a block is not revealed).

### `PATCH /student/profile/update`
**Auth:** required.

**Request (all optional):**
```json
{ "name": "Jane A. Doe", "bio": "CS junior, TA for Data Structures", "department": "Computer Science", "class_level": "Junior" }
```
Only the keys you send are changed. `name` is 3-100 characters, `department` at most 100, `bio` at
most 500. `name` and `department` are plain text and cannot contain `<` or `>`; `bio` cannot contain
anything that looks like an HTML tag. `class_level` must be one of `100 Level`..`500 Level`
(case-insensitive), as in onboarding. Department and class level are also
written to the onboarding record so `GET /profile/academic-info` agrees. Returns "No changes made"
if nothing differed from the stored values.

### `POST /student/profile/skills` / `DELETE /student/profile/skills`
Add/remove a skill tag. Body: `{"skill": "Python"}` for both verbs (the name is in the body, not
the URL, so `C/C++`, `C#` or `.NET` work). Max 10 skills, 50 characters each, plain text (no `<`
or `>`), no case-insensitive duplicates. Removal matches case-insensitively and is idempotent.

**Auth:** required. **400** on invalid/duplicate/over-cap input (POST) or a missing name (DELETE).

### `POST /student/profile/learning-goals` / `DELETE /student/profile/learning-goals`
Add/remove a learning goal. Body: `{"goal": "Learn Machine Learning"}` for both verbs. Removal is
by text (case-insensitive), not list position, so a stale page cannot delete a different goal.
Max 5 goals, 100 characters each, plain text, no case-insensitive duplicates.

**Auth:** required. **400** on invalid/duplicate/over-cap input (POST) or a missing goal (DELETE).

### `POST /student/profile/pin-post/{post_id}` / `POST /student/profile/unpin-post/{post_id}`
Pin/unpin a post to your profile. Max 5 pinned. **Auth:** required. **400** if not yours, not
found, or (pin) already at the cap.

### `GET /student/profile/study-schedule` / `POST /student/profile/study-schedule`
A weekly availability grid, stored on the onboarding record - the same copy the compatibility and
discovery scoring reads, so editing it changes your matches. GET always returns all 7 lowercase
days (empty arrays where unset). POST replaces the whole schedule with a map of day name (any case)
to an array of `morning`/`afternoon`/`evening`; days with no slots may be omitted and repeated
slots are collapsed.

**Auth:** required. **400** on an unrecognized day name or time slot. **404** if you have no
onboarding record.

### `GET /student/skills/popular`
Top 50 skills across all users, with counts (used for the skill autocomplete). The result is
cached for 5 minutes and shared by every app instance. **Auth:** required.

---

## Connections

Connections are StudyHub's mutual "friend" relationship. Status flows are `pending` →
`accepted`/`rejected`, or straight to `accepted` (see auto-accept below), and separately
`blocked`.

### Onboarding suggestions and requests
Moved to the [Onboarding](#onboarding) section: `GET /student/connections/onboarding/suggestions`,
`POST /student/connections/onboarding/connect/{target_user_id}` and
`POST /student/connections/onboarding/connect-all` (authenticated; connecting sends a pending
request).

### `POST /student/connections/help/broadcast`
Broadcasts "I need help with X" to your most relevant connections (scored by subject match;
only connections with relevance > 0 are notified, top 10, via push + in-app *after* the request is
committed). **Auth:** required.

**Request:** `{ "subject": "Linear Algebra", "message": "Stuck on eigenvalues, anyone free?" }` —
`subject` required, plain text, ≤100 chars; `message` optional, ≤300 chars. HTML is stripped.
**400** on invalid input. A user can only have one active request: a new broadcast expires the
previous one (**409** if two race). Requests expire after 2 hours; a scheduled job (every 15 min)
flips `status` to `expired`.

### `GET /student/connections/help/{request_id}`
View a help request (the target of the help-request notification link). Visible to the requester
and their accepted connections; **404** for anyone else. **Auth:** required.

### `POST /student/connections/help/{request_id}/volunteer` / `GET /student/connections/help/{request_id}/volunteers`
Volunteer for (or, as the requester, view volunteers for) a broadcast help request. **Auth:**
required. Only the requester's **accepted connections** may volunteer; anyone else (including
blocked users) gets the same **404** as a missing id. **400** on volunteering for your own /
expired / already-volunteered request (stored atomically, unique per user). The volunteers list
reports `status: "expired"` once `expires_at` has passed.

### `POST /student/connections/help/find`
Find the top 10 users (by expertise score) who can help with a subject, independent of the
broadcast flow. **Auth:** required.

**Request:** `{ "subject": "Organic Chemistry" }`

### `GET /student/connections/requests/received` / `GET /student/connections/requests/sent`
Pending connection requests (`message` is the request message the sender attached). Ordered
newest first. **Auth:** required. Paginated: `?limit` (1–200, default 200) and `?cursor`
(opaque, from `next_cursor`); responses include `total` (true count), `has_more`, `next_cursor`.

### `GET /student/connections/list`
Accepted connections, most recently connected first. Same `?limit` / `?cursor` pagination and
`total` / `has_more` / `next_cursor` fields as above. **Auth:** required.

### `GET /student/connections/unseen/received` / `GET /student/connections/unseen/sent`
Unseen-count badges. Each party has its own flag: *received* counts pending requests **you** haven't
seen; *sent* counts accept/reject responses to requests **you** sent that you haven't seen.
**Auth:** required.

### `POST /student/connections/mark-received-seen` / `POST /student/connections/mark-sent-seen`
Clear the corresponding badge (only the caller's own flag is touched). **Auth:** required.

### `POST /student/connections/request/{user_id}`
Send a connection request. If computed compatibility between you and the target is ≥70%, this
**auto-accepts instantly** instead of creating a pending request — you'll get `connection_status:
"accepted"` back in the same call. Otherwise it's `pending` as usual.

**Auth:** required.

**Request (optional):** `{ "message": "Saw we're both in Data Structures, want to connect?" }`

`message` is plain text, ≤300 chars (HTML stripped; **400** if longer or not a string).

**404** — user not found. **403** — target has blocked you. **429** — you're inside the 24-hour
cooldown after this user rejected a previous request from you; after the cooldown a new request is
allowed in either direction (the row's direction follows the new requester).

### `POST /student/connections/accept/{request_id}` / `POST /student/connections/reject/{request_id}`
**Auth:** required. **404** — not found. **403** — not yours to act on. **400** — not pending.
**409** — lost a race with a concurrent cancel/block/accept (transitions are atomic).

### `DELETE /student/connections/cancel/{request_id}`
Cancel a request you sent. **Auth:** required. **403** if it's not yours, **409** if it was
accepted/blocked in the meantime (a cancel can never delete an accepted connection).

### `DELETE /student/connections/remove/{user_id}`
Remove an accepted connection. **Auth:** required.

### `POST /student/connections/settings`
Toggle the connection-request notification sound. **Auth:** required.

**Request:** `{ "enable_sound": true }` — must be a JSON object with a boolean (**400** otherwise).

### `GET /student/connections/blocked/list`
Users you've blocked. Response `data` is `{ "blocked_users": [...], "total": N }`. **Auth:**
required. (The duplicate `GET /student/connections/blocked` was removed.)

### `POST /student/connections/block/{user_id}` / `POST /student/connections/unblock/{user_id}`
Block turns any existing connection into a block and records who initiated it; blocking is
idempotent and an existing block is never taken over by the other user. Unblock (here **and** at
`POST /student/messages/unblock/{user_id}`) deletes the connection row entirely — you'd need to
send a fresh request to reconnect; it never restores `accepted` status. Only the user who blocked
can unblock (**403** otherwise). **Auth:** required. **400** on blocking yourself.

### `GET /student/connections/mutual/{user_id}`
Mutual connections with another user, capped at 50. **Auth:** required.

### `GET /student/connections/suggestions`
Grouped suggestions: `study_partners` and `mentors`, separately scored. **Auth:** required.

### `GET /student/connections/search?search=...`
User search scoped to exclude anyone in a block relationship with you. Query needs 2+ chars.
Capped at 50 results. **Auth:** required.

### `GET /student/connections/mutuals/discover?min_mutuals=1`
Friends-of-friends discovery. Falls back to generic high-quality suggestions if you have no
connections or nothing clears the `min_mutuals` threshold — check `discovery_type` in the
response (`mutual` vs `generic`). **Auth:** required.

### `GET /student/connections/suggestions/flat?limit=20`
Same suggestion pool as `/suggestions` but ungrouped. **Auth:** required.

### `GET /student/connections/available-now?subject=...`
Connections currently available to help — scored by online status, subject match, and whether
their study schedule covers the current time slot. **Auth:** required.

### `GET /student/connections/overview/{user_id}`
AI-generated "why you two should connect" overview, streamed as **Server-Sent Events**
(`text/event-stream`). Falls back to a template-based (non-AI) overview with `ai_available: false`
if no AI provider is up — still a `200`, not an error.

**Auth:** required. **Rate limit:** `AI_EXPENSIVE`. **400** if the target is yourself.

### `GET /student/connections/{connection_id}/details`
Full detail view: connection row, partner's public profile, mutual connections, shared threads,
interaction metrics, and a health score together (the always-empty `study_history` and the
constant `connection_type` fields were removed). **Auth:** required (must be a party to the
connection, **403** otherwise). **404** unless the connection is `accepted` — a pending, rejected
or blocked party cannot read the other user's profile, presence or last-message preview.

### `GET /student/connections/online?time_window=30` / `GET /student/connections/online/count` / `GET /student/connections/online/department`
Online connections (optionally scoped to your department), using a configurable "last active
within N minutes" window (max 120). **Auth:** required.

### `GET /student/connections/{connection_id}/notes` / `PUT /student/connections/{connection_id}/notes/update` (also `POST`, same behavior)
Private notes you keep on an **accepted** connection — not visible to the other party and
separate from the request message (**404** for any other status). Plain text, 500-char cap
(**400** over). **Auth:** required, must be a party to the connection.

---

## Messages

Direct messages between accepted connections. Messages can't be sent to non-connections; see
`can-message` below to check first.

### `POST /student/messages/resources/upload`
`multipart/form-data`, field `file`, 50MB max. Only an allowlist of extensions is accepted — images
(`jpg jpeg png gif webp`), video (`mp4 mov avi webm`), audio (`mp3 wav ogg m4a`), documents
(`pdf doc docx txt ppt pptx`) and `xls xlsx csv`; anything else is **400**. Images/documents are
content-validated. The caller needs at least one accepted connection (**403** otherwise) and an
oversized `Content-Length` is rejected (**413**) before the body is read. Each upload is recorded
server-side; a message can only attach files its sender uploaded, and uploads never attached to a
message are removed after 24 hours. **Auth:** required.

Response `data`: `{ id, url, type, filename, size, cloudinary_public_id }` — pass the object back
in `send_message.resources` (only `cloudinary_public_id` is trusted).

### `GET /student/messages/shared-media/{partner_id}` / `GET /student/messages/shared-media/{partner_id}/count`
Media shared in your conversation with a partner. `type` query: `images`/`videos`/`documents`/`links`/`all`.
Paginated (`page`, `limit` up to 200; non-numeric or non-positive values and an unknown `type` are
**422**). `counts` are totals for the whole conversation and `pagination.total` counts messages that
have attachments. Visibility is per viewer: clearing your own chat never changes the partner's
shared media. **Auth:** required, must be connected. **403** otherwise.

### `DELETE /student/messages/{message_id}/delete-for-everyone`
Sender-only, and only within **5 minutes** of sending. Marks the message deleted for both sides
(`is_deleted`), replaces the text with "[Message deleted]", clears its attachments and removes the
uploaded files from storage — unless the message has been reported, in which case the files are kept
for moderators. Deleted messages are not returned by history, search or shared media after a reload
(the "[Message deleted]" placeholder is only shown live). **Auth:** required. **404** unknown message,
**403** not the sender or past the window.

### `DELETE /student/messages/{message_id}/delete-for-me`
Removes the message from your own view only. **Auth:** required, must be sender or receiver.

### `DELETE /student/messages/clear/{partner_id}`
Soft-clears your view of an entire conversation. **Auth:** required.

### `GET /student/messages/conversations`
One entry per accepted **or blocked** connection (even ones with zero messages yet), sorted by most
recent visible message, with `total_unread`. Blocked partners carry `is_blocked_by_me` /
`blocked_by_partner` and contribute no unread. Each entry has `partner_online` (presence). Unread uses
the same definition as `/unread-count` and the socket `unread_count` event. **Auth:** required.

### `GET /student/messages/conversation/{partner_id}`
Message history with a partner: the **newest** window, in chronological order. Query: `limit`
(default 50, max 100; `per_page` is a legacy alias), `before_id` (return only older messages — pass
`pagination.next_before_id` from the previous response) and `since` (ISO timestamp, gap-fill; an
unparsable value is **422**). Response `data.pagination` is `{ limit, has_more, next_before_id }`.
Each message is `{ id, sender_id, receiver_id, sender, body, status, reactions, reaction_type,
resources, has_media, media_count, sent_at, is_read, read_at, from_me, is_deleted, client_temp_id, … }`
with UTC timestamps ending in `Z`; `reactions` is `{ type: { emoji, count, users } }`.

Loading history does **not** mark anything read — use the `mark_read` socket event or the mark-read
endpoints.

**Auth:** required. **403** if you're not connected and there's no block relationship either
(nothing to show).

### `POST /student/messages/{message_id}/mark-read` / `POST /student/messages/mark-all-read/{partner_id}`
**Auth:** required.

### `GET /student/messages/unread-count`
Unread messages addressed to you, excluding ones deleted by either route and ones from partners you
are no longer connected to (blocked/removed). **Auth:** required.

### `GET /student/messages/search?q=...&partner_id=...`
Search the messages you can still see (not deleted for you or for everyone, not cleared) with
currently connected partners, optionally scoped to one partner. `%` and `_` match literally. Capped at
50 results; `q` is required and at most 100 characters (**422** otherwise). **Auth:** required.

### `GET /student/messages/can-message/{user_id}`
Check before you try — returns `can_message`, a `reason` string, and `can_connect`. **Auth:**
required.

### `POST /student/messages/block/{user_id}` / `POST /student/messages/unblock/{user_id}`
Same underlying block relationship as the Connections endpoints — this is a convenience alias
reachable from the messaging surface. Unblock behaves identically to the Connections unblock: it
deletes the row and never restores `accepted` status. **Auth:** required.

### `POST /student/messages/report/{message_id}`
Report a message for moderation. Stored as a `MessageReport` together with a `content_snapshot` of the message
(`body`, `sender_id`, and `resources` when it had attachments) so the evidence survives a later
delete-for-everyone.

**Auth:** required, must be the message's receiver. **404** if the message doesn't exist or you can no
longer see it, **409** if you already reported it.

**Request:** `{ "reason": "harassment", "description": "optional detail" }`

---

## Threads

Threads are group study spaces — multi-member chat rooms that can be spun off from a post or
created standalone, with join approval, roles (member/moderator/creator), and their own message
stream (separate from direct Messages).

### `POST /student/threads/create`
Create a thread attached to an existing post (the post must have `thread_enabled: true`).
**Auth:** required.

**Request:**
```json
{
  "post_id": 501, "title": "Study group: Linear Algebra midterm",
  "description": "Weekly sessions leading up to the exam", "tags": ["math", "midterm"],
  "max_members": 10, "requires_approval": true, "member_ids": [12, 45]
}
```
**400** — missing/short title, post not thread-enabled, invalid `max_members`, or `member_ids`
would exceed capacity.

### `POST /student/threads/create-standalone`
Same shape, no `post_id`. Capped at **3 new threads per user per rolling 7 days**. **Auth:**
required. **429** once you hit the cap.

### `POST /student/threads/{resource_id}/details`
Legacy lookup kept for older frontend callers — `resource_id` is a thread ID unless you pass
`{"type": "post"}` in the body, in which case it's treated as a post ID and resolves to that
post's thread. **Auth:** required. **400** (not 404) if nothing matches — a quirk of this
particular legacy route.

### `POST /student/threads/{thread_id}/close` / `POST /student/threads/{thread_id}/reopen`
Creator-only. Closing stops new join requests; existing members can still message. **Auth:**
required. **409** if already in the target state.

### `PATCH /student/threads/{thread_id}`
Creator-only. Update title/description/`max_members`/tags (max 5 tags). Broadcasts
`thread_updated` over WebSocket to members. **Auth:** required.

### `DELETE /student/threads/{thread_id}`
Creator-only. Cascades members, messages, and pending requests; notifies members before deleting.
**Auth:** required.

### `POST /student/threads/{thread_id}/avatar`
Creator-only. `multipart/form-data`, field `file`, 5MB max, content-validated image. **Auth:**
required. **503** if storage isn't configured.

### `GET /student/threads/{thread_id}/stats`
Members-only. Message counts, most-active member, etc. **Auth:** required.

### `GET /student/threads/{thread_id}/settings` / `PATCH /student/threads/{thread_id}/settings`
Creator-only. Settings are `is_open`, `max_members`, `requires_approval`. **Auth:** required.

### `POST /student/threads/{thread_id}/leave`
The creator can't leave — they'd need to delete the thread or hand off ownership first (there's
no ownership-transfer endpoint currently). **Auth:** required, must be a member. **403** for the
creator.

### `DELETE /student/threads/{thread_id}/remove/{user_id}`
Creator or moderator only; can't remove the creator. **Auth:** required.

### `GET /student/threads/{thread_id}/members`
Members-only. Includes a 5-minute-activity-derived `online` flag per member. **Auth:** required.

### `GET /student/threads/pending-requests`
Join requests for threads *you* created, across all your threads. **Auth:** required.

### `GET /student/threads/my-requests`
Your own outstanding join requests, across all threads. **Auth:** required.

### `PATCH /student/threads/{thread_id}/members/{user_id}/role`
Creator-only. `{"role": "moderator"}` or `{"role": "member"}` — the creator's own role can't be
changed here. **Auth:** required. **403** on the creator trying to demote themself via this route.

### `DELETE /student/threads/requests/{request_id}/cancel`
Cancel your own pending join request. **Auth:** required.

### `POST /student/threads/{resource_id}/join`
Request to join. `resource_id` is a thread ID unless `{"type": "post"}` is in the body. Re-request
after a rejection is blocked for **24 hours**. **Auth:** required. **403** if closed, **409** if
already a member/pending/approved, **429** during the rejection cooldown.

### `POST /student/threads/{thread_id}/requests/{request_id}/approve` / `.../reject`
Creator or moderator only. Approve row-locks the thread first to check capacity safely under
concurrent approvals. **Auth:** required. **403** if the thread's now full.

### `POST /student/threads/{thread_id}/invite/{user_id}`
Direct invite, bypassing the approval queue — but the invited user still has to accept. Creator
or moderator only. **Auth:** required. **409** if already a member or already invited.

### `GET /student/threads/invites` / `POST /student/threads/invites/{invite_id}/accept` / `POST /student/threads/invites/{invite_id}/decline`
Manage invites sent to you. **Auth:** required. **403** if the invite isn't addressed to you.

### `POST /student/threads/{thread_id}/members/add`
Bulk-add up to 10 of your accepted connections directly as members (no approval flow). Creator or
moderator only; already-members are silently skipped. **Auth:** required.

**Request:** `{ "user_ids": [12, 45, 88] }`

### `GET /student/threads/{thread_id}/messages`
Cursor-paginated (`before_id`/`after_id`/`limit`, max 50). Marks the page read as a side effect.
Includes `pinned_messages` alongside the regular list. **Auth:** required, members-only.

### `POST /student/threads/{thread_id}/messages`
REST fallback for sending a message — the primary send path is the Socket.IO `send_thread_message`
event, and this endpoint returns a smaller payload (just `message_id`/`sent_at`) than the
WebSocket broadcast does. Use it if you're not maintaining a socket connection.

**Auth:** required, members-only. **400** — empty with no attachment, or over 5000 chars.

### `POST /student/threads/{thread_id}/messages/upload`
25MB max. **Auth:** required, members-only.

### `GET /student/threads/{thread_id}/messages/search?q=...`
Members-only, 2+ char query, capped at 50 results. **Auth:** required.

### `GET /student/threads/{thread_id}/messages/pinned`
**Auth:** required, members-only.

### `PATCH /student/threads/{thread_id}/messages/{message_id}`
Sender-only ownership. AI-generated messages can never be edited. **15-minute edit window** for
ordinary members; moderators/creators have no window. Broadcasts `thread_message_edited`.
**Auth:** required. **403** past the window or on someone else's message.

### `DELETE /student/threads/{thread_id}/messages/{message_id}`
Sender, moderator, or creator can delete. Soft delete — text becomes "[deleted]". Broadcasts
`thread_message_deleted`. **Auth:** required.

### `GET /student/threads/departments`
Thread counts by department (cached 30 min). **Auth:** required.

### `GET /student/threads/popular?limit=20&min_members=3`
Popular threads from departments other than your own — cross-department discovery. **Auth:**
required.

### `GET /student/threads/recommended?limit=10`
Personalized recommendations. **Auth:** required.

### `GET /student/threads/help/suggestions?limit=10`
Users you could help, based on your onboarding `strong_subjects`. **Auth:** required. **400** if
you haven't set any.

### `GET /student/threads/my-threads`
Threads you're a member of, with per-thread unread count and last-message preview. **Auth:**
required.

### `GET /student/threads/open`
All open (joinable) threads, unpaginated. **Auth:** required.

### `GET /student/threads/{thread_id}`
Single thread detail. Members get the full member list; creators/moderators additionally get
pending join requests; non-members get basic info plus their own join/membership status.
**Auth:** required.

### `POST /student/threads/{thread_id}/meeting-notes`
AI-generated meeting notes summarizing the thread's recent messages (configurable `message_range`,
10–500, default 50) into topics/decisions/action items/open questions. Needs at least 3 messages
to summarize. Members-only.

**Auth:** required. **Rate limit:** `AI_EXPENSIVE`. **400** — fewer than 3 messages, or a
non-numeric `message_range`. **503** — AI
unavailable.

### `GET /student/threads/{thread_id}/meeting-notes?limit=5`
Previously generated notes for a thread. **Auth:** required, members-only.

---

## Posts

### `GET /student/posts/feed`
Main feed, cursor-paginated. `filter`: `all`/`connections`/`department`/`trending`/`unsolved`.
`limit` max 20. Optional `post_type` filter. **Auth:** required.

`next_cursor` is **opaque** — pass it back unchanged. It encodes the last row's sort key
(`(posted_at, id)`, or `(score, posted_at, id)` for `trending`), so pages never repeat or skip
rows. A malformed cursor returns **400**. `filter=department` returns an empty feed when the
user's profile has no department.

### `PUT` / `DELETE /student/posts/{post_id}/like`
Idempotent like state: `PUT` ⇒ liked, `DELETE` ⇒ not liked. Repeating a request is a no-op.
Returns `{ liked, count, changed }` — always the authoritative state. **Auth:** required.

### `POST /student/posts/{post_id}/react`
Toggle a like (legacy; prefer `PUT`/`DELETE …/like`). Returns `201` when newly liked, `200` when
unliked, with `{ liked, reacted, count, changed }`. Race-safe. **Auth:** required.

### `POST /student/posts/resource/upload`
`multipart/form-data`, field `file`. Images/documents content-validated. **Auth:** required.
**503** if storage's temporarily down.

### `GET /student/posts/by-type?post_type=question`
Filtered listing with `department`/`tags` (comma-separated) filters and standard pagination.
**Auth:** required. **400** on missing/invalid `post_type`.

### `GET /student/posts/{post_id}/options-menu`
Fresh permission/state snapshot for a post's "..." menu (can edit, can delete, etc). **Auth:**
required.

### `GET /student/posts/by-status?status=unsolved&post_type=question`
Questions/problems grouped by solved status, with a `summary` breakdown. **Auth:** required.
**400** on an invalid `status`.

### `POST /student/posts/{post_id}/view`
Records a view. `views_count` = number of **unique viewers**; the author is not counted. Idempotent
per user and safe under concurrent duplicates (unique `(user_id, post_id)`). `GET
/student/posts/{post_id}` does **not** change the counter. **Auth:** required.

### `GET /student/posts/{post_id}/metrics`
Views, reactions, comments, bookmarks, engagement rate, daily view breakdown, trending flag.
**Auth:** required.

### `POST /student/posts/{post_id}/report`
`{"reason": "spam"|"harassment"|"inappropriate"|"misinformation"|"other", "description": "..."}`.
**Auth:** required. **409** if you've already reported this post and it's still pending review.

### `POST /student/posts/create`
**Auth:** required. **Rate limit:** `WRITE_HEAVY`, plus an in-app spam check (10 posts/hour →
`429`).

**Request:**
```json
{
  "title": "Struggling with recursion in Data Structures",
  "text_content": "Can someone explain how the call stack unwinds for...",
  "post_type": "question", "tags": ["algorithms", "recursion"],
  "thread_enabled": true, "thread_title": "Recursion study group",
  "resources": ["https://example.com/notes.pdf"]
}
```
`department` defaults to your profile department if omitted. `post_type` defaults to
`discussion`. **400** on missing/short/long title or invalid `post_type`.

### `GET /student/posts/{post_id}/quick-view`
Minimal id/title/content lookup — useful for link previews. **Auth:** required.

### `GET /student/posts/{post_id}`
Full detail — post, stats, author, your interaction state, and edit/delete permissions.
Does not change the view counter (use `/view`). **Auth:** required.

### `DELETE /student/posts/{post_id}`
Author-only. Deletes the post's comments/reactions/bookmarks/views/follows/mentions and the
notifications pointing at it, detaches reports (they keep a content snapshot), fixes bookmark-folder
and `total_posts` counters, and removes Cloudinary files after the commit (retryable RQ job). The
post's **discussion thread is kept** (`post_id` becomes `NULL`) — it belongs to its members.
**Auth:** required.

### `PATCH /student/posts/{post_id}/edit`
Author-only. `post_type` and `department` can't be changed here. `thread_enabled` only takes
effect if the post has zero threads spun off so far. **Auth:** required. **400** if the new title
is too short.

### `POST /student/posts/{post_id}/mark-solved` / `POST /student/posts/{post_id}/unmark-solved`
Author-only, question/problem posts only. Unmarking also clears `is_solution` on whichever
comment had it. **Auth:** required. **400** on unsupported post types.

### `POST /student/posts/{post_id}/follow` / `DELETE /student/posts/{post_id}/unfollow`
Get notified on new activity. **Auth:** required. **409** (follow) if already following, **404**
(unfollow) if not.

### `GET /student/posts/my-posts?page=1`
Your own posts, 20 per page. **Auth:** required.

---

## Comments

### `POST /student/posts/{post_id}/mark-solution` / `POST /student/posts/{post_id}/unmark-solution`
Mark/unmark a specific comment as the accepted solution. Post-author-only. Marking auto-unmarks
any previous solution and awards **+15 reputation** to the comment's author, and checks for the
Problem Solver / Genius badges.

**Auth:** required.

**Request:** `{ "comment_id": 933 }`

### `POST /student/comments/{comment_id}/like`
Toggle. **Auth:** required. **400** if the comment's deleted or the post is locked.

### `POST /student/comments/{comment_id}/mark-helpful`
Toggle. Can't mark your own comment. Awards/removes reputation to the comment author (only on
the *first* mark, not on re-marks). **Auth:** required. **403** on your own comment.

### `PATCH /student/comments/{comment_id}` / `DELETE /student/comments/{comment_id}`
Author-only. Delete is a soft delete — text becomes "[deleted]" but the comment structure
(and any replies) stays intact. **Auth:** required.

### `POST /student/comments/create`
Max reply depth is **1** — you can reply to a top-level comment, but not reply to a reply.
**Auth:** required. **Rate limit:** `WRITE_HEAVY`, plus an in-app spam check (30 comments/hour →
`429`).

**Request:**
```json
{ "post_id": 501, "text_content": "Try drawing the call stack frame by frame — helped me a lot.", "parent_id": null }
```
**400** — missing fields, over 5000 chars, post is locked, or exceeding max reply depth.

### `GET /student/posts/{post_id}/comments`
All comments for a post — top-level comments with their direct replies nested inline. No
pagination. **Auth:** required.

### `GET /student/comments/{comment_id}/replies`
Direct replies to a top-level comment. Only works on depth-0 comments (a depth-1 comment can't
have replies by design). **Auth:** required. **400** if called on an already-max-depth comment.

---

## Bookmarks

All routes require auth. Writes are CSRF-protected like every other non-GET route. Every bookmark
belongs to a folder (`Saved` by default); folders and bookmarks are always scoped to the caller, so
another user's folder or bookmark id returns **404**. Limits: 50 post ids per write, 100 per status
lookup, 50 folders per user, notes ≤ 1000 chars, ≤ 10 tags of ≤ 30 chars.

### `GET /student/posts/bookmarked`
Cursor-paginated, feed-grade list of your bookmarks. Each item carries the same post card payload as
`GET /posts/feed` (author, counts, comments preview, `user_interactions`).

**Query:** `cursor`, `limit` (default 12, max 20), `folder_id` (or legacy `folder` = name), `type`
(`question|discussion|announcement|resource|problem`), `tag`, `q` (searches post text and your notes),
`sort` (`recent` | `oldest`).

**Response `data`:** `{ bookmarks: [{ bookmark_id, folder_id, folder, notes, tags, bookmarked_at, post }],
next_cursor, has_more, total, folders }` — `total` and `folders` are returned on the first page only.
**400** on an invalid `cursor` or `type`.

### `PUT /student/posts/{post_id}/bookmark`
Idempotent "bookmark this post". **Body (optional):** `{ folder_id | folder_name, notes, tags }`.
Returns `{ post_id, bookmarked: true, already, bookmark_count, folder }`. **404** if the post does not exist.

### `DELETE /student/posts/{post_id}/bookmark`
Idempotent "remove bookmark". Returns `{ post_id, bookmarked: false, bookmark_count }`.

### `POST /student/posts/bookmarks/status`
**Body:** `{ "post_ids": [..] }` → `{ statuses: { "<id>": { bookmarked, folder_id } } }`.

### `GET /student/posts/bookmarks/stats`
`{ total, folders, by_type }`.

### `PATCH /student/posts/bookmarks/{bookmark_id}`
Edit any of `notes`, `tags`, `folder_id`; omitted keys are unchanged.

### `POST /student/posts/bookmarks/move`
**Body:** `{ "post_ids": [..], "folder_id": 7 }` → `{ moved, folder }`.

### `POST /student/posts/bookmarks/bulk-remove`
**Body:** `{ "post_ids": [..] }` → `{ removed, results }`.

### Folders
- `GET /student/posts/bookmarks/folders` — list (creates `Saved` if missing).
- `POST /student/posts/bookmarks/folders` — `{ name, description?, icon?, color? }` → **201**; **409** on a duplicate name.
- `PATCH /student/posts/bookmarks/folders/{id}` — rename/recolor; the default folder can't be renamed (**400**).
- `DELETE /student/posts/bookmarks/folders/{id}?mode=move|delete` — `move` (default) keeps the bookmarks and moves them to `Saved`; `delete` removes them too. The default folder can't be deleted (**400**).

### `POST /student/posts/bookmark/toggle`
Multi-post toggle (kept for compatibility). **Request:** `{ "post_ids": [501, 502], "folder_id" | "folder_name", "notes", "tags" }`.
Max 50 ids. Prefer `PUT`/`DELETE` for new code.

### `POST /student/posts/{post_id}/bookmark`
**Deprecated** single-post toggle. `201` when newly bookmarked, `200` when removed.

### `POST /student/posts/bulk/bookmark`
**Deprecated** bulk add, max 50 ids.

---

### `GET /student/comments/{comment_id}/resources` / `GET /student/posts/{post_id}/resources`
Get the attached files/links for a comment or post. **Auth:** required. **400** (not 404) if the
comment/post doesn't exist — a legacy quirk of these two routes.

### `GET /student/posts/tags/{tag}`
Posts filtered by a single tag, paginated. **Auth:** required.

### `GET /student/posts/tags`
Trending tags, top 50, with your own previously-used tags weighted toward the top. Returns a
flat map of tag → count. **Auth:** required.

### `GET /student/posts/{post_id}/ask-learnora` / `POST /student/posts/{post_id}/ask-learnora`
Ask the AI about a specific post. Non-streaming — full answer in one response (contrast with the
chat endpoint under Learnora, which streams). GET uses a default "explain this post" prompt;
POST lets you supply `{"question": "..."}`.

**Auth:** required. **Rate limit:** `AI_EXPENSIVE`. **503** if no AI provider is available.

### `POST /student/posts/{post_id}/refine`
Stream an AI-refined title and body for your own post. Author-only (**403** otherwise). Nothing is
saved — review the result, then call `apply-refinement` below. **Auth:** required.
**Rate limit:** `AI_EXPENSIVE`.

**Request (optional):** `{ "instructions": "make it more concise" }`

**Response:** `text/event-stream`. `{"type": "start"}`, then `{"content": "..."}` fragments, then a
final `{"type": "done", "success": true, "refined": {"title": "...", "content": "..."}}`. On a
provider failure or unparseable output the final event is `{"type": "done", "success": false}`.

### `PATCH /student/posts/{post_id}/apply-refinement`
Apply an AI-suggested title/content rewrite back onto the post. Author-only. Re-runs @mention
detection against the new content.

**Auth:** required. **Rate limit:** `AI_EXPENSIVE`.

**Request:** `{ "title": "...", "content": "..." }` (at least one required)

---

## Homework

Assignments you track for yourself, optionally shared for peer help.

### `GET /student/homework/{assignment_id}/helpers`
Owner-only, and only if the assignment is currently shared for help. **Note:** this route uses a
different response envelope than the rest of the API — `{"success": true/false, ...}` instead of
`{"status": "success"/"error", ...}` — and returns a bare `500` with that same shape on unexpected
errors rather than the standard error format.

**Auth:** required.

### `GET /student/activity/feed`
Recent homework activity from your connections, last 2 hours only, capped at 50 items. **Auth:**
required.

### `GET /student/homework/my-streak`
Your help-streak: current/longest, whether you helped today, whether the streak's at risk of
breaking. **Auth:** required.

### `GET /student/homework/champions`
This week's top homework helpers. **Heads up:** the underlying `WeeklyChampion` table has no
write path anywhere in the codebase — nothing currently populates it, so expect this to come back
empty until that job exists (see `ARCHITECTURE.md` §5.6).

**Auth:** required.

### `GET /student/assignments`
Cursor-paginated list. `status`: `active`/`completed`/`all`. `sort`: `priority`/`due_date`/`created_at`.
Includes suggestions and summary stats alongside the list. **Auth:** required.

### `POST /student/assignments`
**Auth:** required.

**Request:**
```json
{
  "title": "Problem Set 4", "subject": "Linear Algebra",
  "due_date": "2026-09-28T23:59:00Z", "difficulty": "hard",
  "estimated_hours": 3, "share_for_help": false,
  "resources": [{ "url": "https://example.com/ps4.pdf", "type": "document" }]
}
```
`due_date` must be in the future. **400** on missing title/due_date, bad date format, past date,
or malformed `resources`.

### `PUT /student/assignments/{assignment_id}` / `DELETE /student/assignments/{assignment_id}`
Owner-only. Delete cascades any help submissions on it. **Auth:** required.

### `POST /student/assignments/{assignment_id}/quick-actions`
Owner-only. `{"action": "mark_complete"|"start_working"|"share_for_help"|"unshare"}`. **Auth:**
required. **400** on an unknown action or a no-op (already shared/unshared).

### `GET /student/homework/feed`
Assignments your connections have shared for help. `sort`: `urgency`/`recent`/`difficulty`.
Cursor-paginated. **Auth:** required.

### `POST /student/homework/{assignment_id}/offer-help`
Requires an accepted connection with the assignment's owner; can't offer help on your own
assignment. **Auth:** required. **403** if not connected to the owner. **400** if not shared or
already helping.

### `GET /student/homework/my-help-requests`
Help requests on assignments *you* posted. `status` filter available. No pagination. **Auth:**
required.

### `GET /student/homework/helping`
Assignments *you're* helping with. Same filter/shape as above. **Auth:** required.

### `GET /student/homework/submission/{submission_id}`
Full submission detail — visible to either the requester or the helper. **Auth:** required.
**403** for anyone else.

### `POST /student/homework/submission/{submission_id}/submit-solution`
Helper-only. **Auth:** required.

**Request:** `{ "solution_text": "Here's the approach...", "resources": [] }`

### `POST /student/homework/submission/{submission_id}/give-feedback`
Requester-only. Updates the helper's streak when marked helpful and completed.

**Request:**
```json
{ "feedback_text": "This saved me!", "reaction_type": "lifesaver", "rating": 5, "is_helpful": true, "mark_complete": true }
```
**Auth:** required. **400** if a solution hasn't been submitted yet.

### `DELETE /student/homework/submission/{submission_id}/cancel`
Requester can cancel anytime; helper can only cancel **before** submitting a solution. **Auth:**
required. **403** for a helper trying to bail after submitting.

### `GET /student/homework/stats` / `GET /student/homework/stats/charts`
Dashboard data — overall stats and chart-ready series (daily activity, subject completion rates,
reactions received, response time). **Auth:** required.

---
## Leaderboard

### `GET /student/leaderboard/global?period=all_time&page=1&per_page=50`
`period`: `all_time`/`weekly`/`monthly`. Max `per_page` 100. **Auth:** required.

### `GET /student/leaderboard/department?department=...&period=...`
Defaults to your own department if `department` isn't supplied. **Auth:** required. **400** if
no department can be determined either way.

### `GET /student/leaderboard/me`
Your standing across global and department scopes, plus percentile and nearby entries. **Auth:**
required.

### `GET /student/leaderboard/nearby?range=5`
Entries ranked just above/below you (max range 20). **Auth:** required.

### `GET /student/leaderboard/connections`
Leaderboard scoped to just your connections. **Auth:** required.

### `GET /student/leaderboard/rising?limit=10`
Biggest rank improvements. **Auth:** required.

### `GET /student/leaderboard/stats`
Aggregate stats across the leaderboard. **Auth:** required.

### `GET /student/leaderboard/filters`
Available period/department filter options plus your own defaults. **Auth:** required.

### `GET /student/leaderboard/breakdown?period=weekly`
How your score is composed: positive/negative totals and a per-action count/points map, built from
your **50 most recent** reputation-history events in the period (so totals cap at those 50), plus
your 10 latest events, all-time reputation, level, and login/help streaks. `period`:
`weekly` (default)/`monthly`/`all_time`. Cached ~120s and invalidated whenever your own reputation
changes. **Auth:** required. **400** on a bad `period`.

### `GET /student/leaderboard/rank-history?days=30`
Your rank/score over time, max 90 days. **Auth:** required.

### `POST /student/leaderboard/snapshot`
Take a leaderboard snapshot on demand — the same `take_snapshot()` the weekly (Sunday 00:05 UTC) and
monthly (1st, 00:10 UTC) scheduled jobs run (see `BACKGROUND_JOBS.md`), under the same distributed
lock. **Auth:** required, and the caller must be an `admin` or `system` account (**403** otherwise —
the same gate as the other ops cards on the admin page). Needs the CSRF header like every
`/student` mutation.

**Request:** `{ "type": "weekly" | "monthly" }` (defaults to `weekly`). **400** on any other value.

- **201** `{ "created": 120, "skipped": 0, "total_ranked": 120, "snapshot_created": true }` when rows were created.
- **200** with `"snapshot_created": false` when nothing was created: today's snapshot already exists, or there is nobody to rank.
- **409** when a snapshot (scheduled or manual) is already running; **503** when the lock service (Redis) is unreachable.

---

## Reputation

### `GET /student/reputation/rising-stars?limit=10&days=7`
Users with the fastest-growing reputation over the window. **Auth:** required.

### `GET /student/reputation/me`
Total, current level, next level, points needed, and a category breakdown. **Auth:** required.

### `GET /student/reputation/history?page=1&per_page=20`
Paginated log of reputation-affecting events. **Auth:** required.

### `GET /student/reputation/stats`
Comparisons against department/global averages. **Auth:** required.

### `GET /student/reputation/levels`
The five reputation tiers (Newbie/Learner/Contributor/Expert/Master) with their point thresholds.
Public — no auth needed, since it's reference data. **Auth:** none.

---

## Badges

### `GET /student/badges/available?category=...`
All badges that exist, optionally filtered by category. **Auth:** required.

### `GET /student/badges/my-badges`
**Auth:** required.

### `GET /student/badges/progress`
Your progress toward badges you haven't earned yet. **Auth:** required.

### `GET /student/badges/{badge_id}/details`
Criteria, your current progress, and who else has earned it. **Auth:** required.

### `POST /student/badges/feature/{badge_id}`
Feature/unfeature an earned badge on your profile — max 3 featured at once. **Auth:** required.
**400** if not earned or already at the cap.

### `GET /student/badges/top-earners?limit=10`
**Auth:** required.

### `POST /student/badges/check-all`
Manually re-run badge-qualification checks and award anything newly earned (normally this
happens as a side effect of the actions that trigger badges — this is a manual re-check).
**Auth:** required.

### `GET /student/badges/user-badges/{id}`
Another user's earned badges. **Auth:** required.

---

## Analytics

All scoped to the calling user. **Auth:** required on every endpoint in this section.

### `GET /student/analytics/overview`
High-level dashboard summary.

### `GET /student/analytics/activity-heatmap?days=90`
Daily activity counts, GitHub-style, max 365 days.

### `GET /student/analytics/engagement?period=month`
`period`: `week`/`month`/`quarter`/`year`.

### `GET /student/analytics/impact`
Your impact on others — people helped, solutions accepted, etc.

### `GET /student/analytics/insights`
Personalized, generated recommendations/observations.

### `GET /student/analytics/comparison`
You vs. department/global averages.

### `GET /student/analytics/post/{post_id}`
Analytics for one of your own posts. **403** if it's not yours.

### `GET /student/analytics/weekly-summary`
This week's activity digest.

### `GET /student/analytics/export?format=json`
`format`: `json` (default, standard envelope) or `csv` (raw `text/csv` body). **400** on an
unrecognized format.

---

## Search

### `GET /student/search/unified?q=...&type=all&limit=...`
Combined users/posts/threads search. `type`: `all`/`users`/`posts`/`threads`. **Auth:** required.
**400** if `q` is under 2 characters.

### `GET /student/search/users?q=...&department=...&class_level=...`
Paginated. **Auth:** required.

### `GET /student/search/users/top-contributors?limit=10&department=...`
**Auth:** required.

### `GET /student/search/posts?q=...&post_type=...&department=...`
Paginated. **Auth:** required.

### `GET /student/search/posts/unanswered?department=...`
Paginated. **Auth:** required.

### `GET /student/search/posts/trending?period=week&limit=20`
`period`: `day`/`week`/`month`. **Auth:** required.

### `GET /student/search/threads?q=...`
Paginated. **Auth:** required. **400** if `q` is under 2 chars.

### `GET /student/search/threads/open?q=...`
Open (joinable) threads only. **Auth:** required.

### `GET /student/search/global?q=...`
Broader alias of `/unified`. **Auth:** required.

### `GET /student/search/suggestions?q=...`
Search-as-you-type completions. **Auth:** required.

### `GET /student/search/tags/popular?limit=20`
Public reference data. **Auth:** none.

### `GET /student/search/filters/departments` / `GET /student/search/filters/class-levels`
Lists for populating filter dropdowns. **Auth:** none.

### `GET /student/search/discovery/for-you`
Personalized mixed-content discovery feed. **Auth:** required.

### `GET /student/search/history?limit=10` / `POST /student/search/history` / `DELETE /student/search/history`
Your recent search queries — view, save one, or clear all. **Auth:** required.

---

## Notifications

### `GET /student/profile/notifications/all?limit=50&before_id=...&unread_only=false&type=...`
One page of your notifications, newest first (`limit` 1-100, default 50). The response carries
`has_more` and `next_cursor`: pass `next_cursor` as `before_id` to fetch the next page. `type` is a
filter chip (`engagements`, `mentions`, `connections`, `threads`, `homework`, `badges`) or an exact
notification type. `unread_count` is your total unread count, not just this page's. A malformed
`limit`/`before_id`, or a cursor that is not one of your notifications, is a **400**. **Auth:** required.

### `GET /student/profile/notifications/unread-count`
Just `{ "unread_count": n, "enable_notification_sound": bool }`, for badges. **Auth:** required.

### `POST /student/profile/notifications/mark-all-read`
Optional body `{ "type": "...", "before_date": "..." }`. Returns `marked_count`. **Auth:** required.

### `POST /student/profile/notifications/{notification_id}/mark-read`
Idempotent. Unknown or someone else's notification is a **404**. **Auth:** required.

### `DELETE /student/profile/notifications/{notification_id}`
Unknown or someone else's notification is a **404**. **Auth:** required.

### `DELETE /student/profile/notifications/delete-all?type=...&read_only=false`
Returns `deleted_count`. **Auth:** required.

### `POST /student/profile/notifications/settings`
`{ "setting": "enable_notification" | "enable_notification_sound", "value": true|false }` sets the
setting; repeating the request is harmless. Omitting `value` flips it (older clients). A non-boolean
`value` or any other setting name is a **400**. `enable_notification` is applied when notifications are
*created*: while it is off nothing new is stored or pushed, and existing notifications stay visible.
(There is no `GET` for settings; `GET .../all` returns the two values.) **Auth:** required.

---

## Learnora (AI Assistant)

StudyHub's built-in AI chat assistant, separate from the post-level "ask AI" endpoint covered
elsewhere.

### `POST /student/learnora/api/chat`
Streams the reply as **Server-Sent Events**. The conversation must already exist — create one
with `POST /conversation/new` first.

**Auth:** required (JWT + `X-CSRF-Token`). **Rate limit:** `AI_EXPENSIVE` (10/hour), plus a daily
message quota (`daily_limit_reached`).

**Request:** `multipart/form-data` (so files can ride along). Fields:

| Field | Notes |
|---|---|
| `conversation_id` | **Required.** Integer id of a conversation you own. |
| `message` | Text, trimmed and capped at 2000 chars. May be empty only when answering an unanswered seed message (see `/conversation/new`) or when `is_continue=true`. |
| `is_continue` | `"true"` to extend the last, incomplete assistant reply. Does not consume daily quota. |
| `mode` | Optional, defaults to `fast_response`. |
| `post_id` | Optional integer; attaches a post as context. |
| any file field | Up to 5 attachments per message; unsupported types and oversize files are rejected before parsing. |

**SSE events** (each is `data: {...}`):

- `start`: `{ "type": "start", "model", "provider" }`, sent first
- `provider_switch`: `{ "type": "provider_switch", "new_provider" }`, only before any text was streamed
- text chunks: `{ "content": "..." }`
- error: `{ "error": "<user-safe text>", "code": "provider_timeout" | "provider_busy" | "provider_unavailable" | "provider_error" | "internal_error" }`
- final `done`: `{ "type": "done", "tokens": <int>, "complete": <bool>, "can_continue": <bool>, "provider": "<name>", "quota": { "daily_used", "daily_limit", "remaining" }, "code"?: "<error code>" }`

`tokens` is an estimate of the *text* sent in attachments (images are not counted).
`can_continue` is true when the reply was cut off (token limit or the stream deadline) and no
error occurred.

**Errors before the stream starts** (JSON `{ status, code?, message }`):

| Status | `code` | Meaning |
|---|---|---|
| 400 | `unsupported_file_type` / — | Missing/invalid `conversation_id`, empty message, too many attachments, bad file |
| 404 | — | Conversation not found (or not yours) |
| 409 | `turn_in_progress` | A reply is already being generated for this conversation |
| 409 | `nothing_to_continue` | `is_continue=true` but the last message is not an incomplete assistant reply |
| 410 | — | Conversation was deleted (archived) |
| 413 | `file_too_large` | An attachment exceeds its type's size cap |
| 429 | `daily_limit_reached` | Daily quota used up (resets at midnight UTC); also 429 without a code for the per-hour limiter and the 500-messages-per-conversation cap |
| 503 | `provider_unavailable` | No AI provider is available |

### `POST /student/learnora/api/conversation/new`
Creates a conversation. **Auth:** required. **Rate limit:** `WRITE_HEAVY`; requests that include
an `initial_message` also spend `AI_EXPENSIVE` (the title is AI-generated).

**Request (JSON, optional):** `{ "initial_message": "Explain eigenvalues" }`. The text is stored
as the first user message (trimmed to 8000 chars; long text keeps its head and tail with a
marker) and seeds the title. Call `/chat` with this `conversation_id` and an empty `message` to
get the reply.

**Response:** `201` with `{ conversation_id, title, initial_message, seed_shortened, created_at }`.
A request with no `initial_message` returns **`200`** with the same shape plus `reused: true`
when you already have an empty conversation: that one is handed back instead of creating another.

### `GET /student/learnora/api/conversation/list?limit=50`
Your active conversations, newest activity first. **Auth:** required. `limit` 1-100 (default 50);
there is no `page` parameter.

**Response:** `{ status, data: [ { conversation_id, title, total_messages, tokens_used, is_last_message_complete, last_message_at, created_at } ], count }`. Timestamps are ISO-8601 UTC with a `Z`.

### `GET /student/learnora/api/conversations/{conversation_id}?page=1&per_page=20&before=<iso>`
Messages in a conversation, newest page first (messages within a page are chronological).
**Auth:** required, owner-only. `per_page` 1-100. `before` is an ISO timestamp cursor: only
messages strictly older than it are paged, which is how the UI loads earlier history without
skipping turns when new messages arrive.

**Response `data`:** `{ id, title, messages, pagination: { page, per_page, total_messages, has_more }, total_messages, tokens_used, is_last_message_complete, last_message_at, created_at }`.

### `DELETE /student/learnora/api/conversation/{conversation_id}`
Soft-deletes (archives) the conversation. **Auth:** required, owner-only. `409` if already
archived. Archived conversations and their uploaded files are purged permanently after
`AI_ARCHIVE_RETENTION_DAYS` (default 30).

### `POST /student/learnora/api/conversation/{conversation_id}/clear`
Wipes messages and deletes their uploaded files; keeps the conversation shell. The title is reset
to `New Conversation`. **Auth:** required, owner-only.

### `PUT /student/learnora/api/conversation/{conversation_id}/title`
**Request:** `{ "title": "Eigenvalue explanations" }` (max 200 chars). **Response:**
`{ data: { conversation_id, title } }`. **Auth:** required, owner-only.

### `POST /student/learnora/api/chat/reset-title`
Regenerates a conversation's title from its first user message. **Auth:** required, owner-only.

**Request:** `{ "conversation_id": 88 }`. **Response:** `{ data: { conversation_id, title } }`.
`400` when the conversation has no user messages.

### `POST /student/learnora/api/upload/attachment`
`multipart/form-data`, field `file`, content-validated for images/documents. **Auth:** required.

**Response `201`:** `{ data: { url, public_id, filename, size, mime_type, file_category } }`.

### `GET /student/learnora/api/stats`
Your daily quota: `{ data: { user_quota: { daily_used, daily_limit, remaining, reset_date } } }`.
Admin/system accounts also receive `provider_stats`. **Auth:** required.

---

## Admin

Served by the top-level `/admin` blueprint, not under `/student`. Every mutating request (`POST`)
needs the same CSRF double-submit as the student routes: an `X-CSRF-Token` header equal to the
`csrf_token` cookie (the admin page's client sends it automatically); **403** otherwise.
**Rate limit:** `ADMIN` tier (20/min per user) on every route.

| Gate | Roles | Routes |
|---|---|---|
| ops | `admin`, `system` | `/admin/health`, `/admin/scheduler`, `/admin/ai-providers`, `/admin/reconciliation/run`, `POST /student/leaderboard/snapshot` |
| moderation | `admin`, `moderator` | `/admin/moderation/*` |
| page | `admin`, `system`, `moderator` | `GET /admin` (renders only the cards the role can use) |

### `GET /admin`
The admin panel page. A signed-out browser is redirected to the login page; API-style requests get
the JSON `401`. `/admin/` works too.

### `GET /admin/health`
DB connectivity, Redis connectivity/latency, email config, which rate-limiter backend is active
(`redis`/`memory`), and current environment. Failure details are logged, not returned: an
unreachable dependency shows `"error": "unreachable"`, and a missing Redis `"configured": false`.

### `GET /admin/scheduler`
Every registered job with its last run (`status` ok/error, `finished_at`, `duration_seconds`,
`instance`). The job list and last-run records are shared state written to Redis by whichever
instance ran the job, so they are the same on every instance (see `BACKGROUND_JOBS.md`).
`running`, `instance_runs_scheduler`, `next_run_time` and `trigger` describe only the instance that
answered (an instance started with `SCHEDULER_ENABLED=false` reports `running: false`).

### `GET /admin/ai-providers`
Gateway client health from `provider_manager.get_stats()` — whether `LLM_GATEWAY_BASE_URL` /
`LLM_GATEWAY_API_KEY` are configured (`configured`), `base_url`, `project_id`, the resolved
`text_model`/`vision_model`, `supports_vision`, the fallback-chain lengths, `cooling_down` after a
failed gateway call, `cooldown_period_seconds`, and `state_source` (`redis`, shared across
instances, or `in-memory`, per instance). Unconfigured, only `configured` and `state_source` are
returned. Per-provider/per-key detail lives in llm-gateway's own admin surface — see
[github.com/Devpaul-01/llm-gateway](https://github.com/Devpaul-01/llm-gateway).

### `POST /admin/reconciliation/run`
Manually triggers the denormalized-counter reconciliation on demand — the same logic the weekly
job runs, under the same distributed lock as the scheduled job. Returns how many counters were
checked, how many drifts were found, and how many were auto-corrected vs. just flagged. **409** if
a reconciliation is already running or Redis is unreachable. Written to the audit log.

### `GET /admin/moderation/reports`
The moderation queue: post and message reports merged. Query: `status` (`pending` default |
`reviewed` | `all`), `type` (`post` | `message` | `all`), `page`, `per_page` (max 100); an unknown
`status`/`type` is **400**. The pending queue is oldest-first, `reviewed`/`all` newest-first.
Filtering, ordering and paging are done in SQL. Timestamps are UTC with a `Z` suffix. A report
outlives its content: if the post/message was deleted, `content_id` is `null` and
`content_preview` comes from the snapshot taken when it was reported, with `"removed": true`.

### `POST /admin/moderation/reports/{post|message}/{id}/resolve`
Resolves a pending report and carries out the action in the same transaction.
**Body:** `{ "action_taken": "no_action" | "warning_issued" | "content_removed", "review_notes"?: string (≤2000), "severity"?: "low" | "medium" | "high" }`.

- `content_removed` — a post is deleted (its reports are kept, with their snapshot) and a message is hidden for everyone; the other pending reports about the same content are closed with the same decision.
- `warning_issued` — a warning is created for the content's author/sender and they are notified. **409** if that account no longer exists; **400** if it is not a student (nothing is committed).
- `no_action` — just closes the report.

A report can be resolved once: of two concurrent resolvers one gets **200** and the other **409**
naming the winner. **404** for an unknown report, **400** for a bad `report_type`/`action_taken`.

### `POST /admin/moderation/warnings`
Issue a warning outside a report. **Body:** `{ "user_id": int, "reason": string (≤200), "severity"?: "low"|"medium"|"high", "description"?: string (≤2000), "related_type"?: "post"|"message", "related_id"?: int, "expires_in_days"?: 1..365 }`.
Only student accounts can be warned. `related_type`/`related_id` go together and must exist and
belong to that user. The user is notified (`moderation_warning`). The same warning repeated within a
minute returns the existing one with **200** and `"created": false` (a new one is **201**).

### `GET /admin/moderation/warnings/{user_id}`
A user's warning history, newest first (max 200). `?active=true` limits it to active, unexpired
warnings; each warning reports `is_active` and `expired`.

### Audit log
Every resolution, warning, reconciliation run and snapshot writes one line to the application log:
`admin_audit event=<event> actor_id=<id> actor_role=<role> …`.

---

## WebSocket Events

Real-time delivery runs over Socket.IO, not plain HTTP, so it isn't part of `openapi.yml`. The REST
endpoints above cover the same data as a fallback (e.g. `POST /student/threads/{thread_id}/messages`
sends a message with no socket open), but the WebSocket layer is the primary low-latency path.

Handlers live in `services/websocket_messages.py` (direct messages, presence, sync) and
`services/websocket_threads.py` (group threads, receipts, Learnora). `services/websocket_events.py`
is an older, unused manager and is not registered by the app. Direct-message handlers other than
`connect`, `disconnect`, `authenticate` and `ping` are wrapped in an `auth_required` decorator; the thread
handlers resolve the socket's user themselves.

### Direct messages and presence (14 events)

| Event (client → server) | Payload | Server emits |
|---|---|---|
| `connect` | — (reads the `access_token` cookie from the handshake, falling back to a token in the `auth` payload) | `authenticated`; a `user_status_changed` presence broadcast |
| `authenticate` | legacy — only confirms the identity `connect` established | `authenticated` or `auth_error` |
| `disconnect` | — | `user_status_changed` |
| `send_message` | `{ receiver_id, body, client_temp_id, resources }` — `client_temp_id` is a `[A-Za-z0-9_-]{1,64}` token and is the **idempotency key**; `resources` entries must reference the sender's own uploads (`cloudinary_public_id`) | `message_sent` (to every session of the sender, full message), `new_message` (to the receiver's sessions), `message_error` `{ message, code, client_temp_id }` |
| `typing` | `{ receiver_id, is_typing }` — only delivered between connected users | `typing_started` / `typing_stopped` |
| `mark_read` | `{ message_ids }` — max 200; only messages addressed to the caller are updated | `messages_read` `{ message_ids, reader_id }` to each real sender |
| `delete_message_for_me` | `{ message_id }` | `message_deleted_for_you` (all of the caller's sessions) |
| `delete_message_for_everyone` | `{ message_id }` — within a 5-minute window | `message_deleted_for_everyone` (both users) |
| `add_message_reaction` / `remove_message_reaction` | `{ message_id, emoji }` (`emoji` is a reaction key such as `love`, `fire`, `thumbs_up`) / `{ message_id }` — participants only | `reaction_added` / `reaction_removed` `{ message_id, reactions }` to both participants |
| `get_online_status` | `{ user_ids }` | `online_statuses` `{ statuses: { "<id>": bool } }` |
| `request_unread_count` | — | `unread_count` `{ count }` |
| `sync_state` | `{ last_sync, after_id }` — cursor of the newest *incoming* message the client saw | `sync_complete` |
| `ping` | — | `pong` `{ timestamp }` |

**Errors.** `message_error` reports a failed send (`code`: `invalid_payload`, `invalid_receiver`,
`invalid_message`, `invalid_attachment`, `empty_message`, `not_connected`, `rate_limited`,
`send_failed`, …) with the `client_temp_id` so the client can mark the optimistic bubble failed. Every
other refused event emits `error` `{ message, code, event, client_temp_id? }` (`code`: `rate_limited`,
`message_not_found`, `permission_denied`, `delete_window_expired`, `invalid_reaction`, `too_many_ids`,
`not_connected`, …).

**Rate limits** (per user, shared across instances through Redis, fail-open): send 30/min, reactions
60/min, `mark_read` 60/min, deletes 30/min, typing 120/min (dropped silently), `sync_state` 10/min.
Inbound packets are capped at 100 KB. Sockets are accepted only from `CORS_ALLOWED_ORIGINS`
(same-origin when unset).

`sync_state` is the reconnect path. It returns incoming **direct** messages after the cursor, oldest
first, in the same shape as REST history: `{ messages, count, has_more, next_cursor }`. While
`has_more` is true the client sends `next_cursor` (`{ last_sync, after_id }`) back to continue. With no
`last_sync` it returns an empty list. Thread messages are not included.

### Threads (15 events)

| Event (client → server) | Payload | Server emits |
|---|---|---|
| `join_thread_room` / `leave_thread_room` | `{ thread_id }` | `thread_room_joined` |
| `send_thread_message` | `{ thread_id, text_content, attachment_url, attachment_name, attachment_type, attachment_size, attachments, reply_to_id, client_temp_id }` | `new_thread_message` to the room; `thread_error` on failure |
| `thread_typing` / `thread_typing_stop` | `{ thread_id }` | `thread_typing_started` / `thread_typing_stopped` (everyone but the sender) |
| `add_thread_reaction` / `remove_thread_reaction` | `{ message_id, emoji }` / `{ message_id }` — re-sending the same emoji toggles it off | `thread_reactions_updated` |
| `edit_thread_message` | `{ message_id, text_content }` — 15-minute edit window | `thread_message_edited` |
| `delete_thread_message` | `{ message_id }` — sender, or the thread's creator/moderators | `thread_message_deleted` |
| `pin_thread_message` / `unpin_thread_message` | `{ message_id }` — creator/moderator only, max 5 pins | `thread_message_pinned` / `thread_message_unpinned` |
| `mark_thread_read` | `{ thread_id }` | `message_status_updated` to each sender (read receipts) |
| `message_delivered` | `{ message_id }` — sent when a client first renders another user's message | `message_status_updated` to the sender |
| `request_ai_response` | `{ thread_id, question, mode }` — `mode`: `summarize`, `quiz`, or default | `learnora_thinking`, then `new_thread_message` with the reply |
| `thread_ai_action` | `{ thread_id, action, message_id, target_lang }` | `learnora_thinking`, then the result |

### Server pushes triggered by REST calls

Some events are emitted by HTTP handlers rather than socket handlers: `thread_updated`,
`thread_deleted` and `thread_joined` (thread edits, deletion and member adds).

Rate limits: thread messages default to 30 per 60s and thread AI actions to 10 per 300s per user, both
tunable (see `THREAD_MSG_RATE_*` and `THREAD_AI_ACTION_RATE_*` in the README's environment table).
