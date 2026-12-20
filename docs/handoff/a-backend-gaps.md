# Agent A (Entry & Community): backend gaps and plan corrections

Findings from reading the backend and running it. Each says what was observed, the effect on the
SPA, and what the SPA does meanwhile. Nothing here was worked around with an invented endpoint.

## 1. Emailed links and Google failure redirects gain an `/api` prefix in production (blocker for email flows) — FIXED

**Observed.** `public_url()` (routes/student/helpers.py) builds the link in verification and reset
emails with `url_for(endpoint, _external=False)` appended to `PUBLIC_BASE_URL`. The Vercel route for
`/api/*` sets `X-Forwarded-Prefix: /api` and the app uses `ProxyFix(x_prefix=1)`, so `url_for`
includes `/api`. Reproduced with a minimal Flask app using the same `ProxyFix` arguments:

| Request | Emailed link | Google failure redirect |
|---|---|---|
| via the `/api` proxy | `https://app.example/api/student/verify-email/TOK` | `/api/student/login?error=oauth_failed` |
| direct (local dev) | `https://app.example/student/verify-email/TOK` | `/student/login?error=oauth_failed` |

**Effect.** In production the emailed link points at `/api/student/verify-email/<token>`. That GET is
proxied to the legacy Jinja page instead of reaching the SPA, so the legacy redirect in plan section 3
never runs. Same for password reset links and for every `?error=` redirect after a failed Google
sign-in. Locally nothing is wrong, which is why it will not show up in dev.

**Needed (backend).** Build emailed links and the Google failure redirects without the script root,
for example `PUBLIC_BASE_URL + url_for(..., _external=False).removeprefix(request.script_root)`, or
hard-code the `/student/...` path as the success redirects already do. Existing coverage
(`tests/integration/test_stream_token.py`) only checks `_external=True` for OAuth.

**SPA meanwhile.** The legacy redirects and pages are built for `/student/...`; the login page reads
`?error=` for the Google failure codes. They work as soon as the links stop carrying `/api`.

**Fixed on the backend.** `routes/student/helpers.py::site_path()` strips the script root; `public_url()` and every
`?error=` login redirect in `routes/student/auth.py` use it. Tests: `tests/integration/test_stream_token.py::TestSitePathsBehindPrefix`.
The OAuth start and callback URLs keep the `/api` prefix on purpose, because they are API routes.

## 2. `POST /student/onboard/<email>` is a questionnaire, not "pick a username and password"

Plan section 14 and the redirect table treat `/student/onboard/:email` as the complete-registration step.
The route saves department, class level, subjects, learning style, study preferences, help/strong
subjects, schedule and session length, then (for a registering user) moves the account on. Choosing a
username and password is `POST /student/complete-registration`. Onboarding is explicitly optional there.

**SPA meanwhile.** The redirect goes to `/complete-registration` as the plan says. The questionnaire has
no screen in the plan (the study-schedule grid is built: days x morning/afternoon/evening). **Resolved in the SPA:** `/onboarding` step 1 is the questionnaire (skippable), step 2 is
connection suggestions. `/complete-registration` now navigates there. Still open for the lead: confirm that placement.

## 3. `POST /student/set-password` does not sign the user in

It revokes every session and answers "You can now sign in". The plan checklist says the reset link
"signs the user in afterwards". The SPA does this itself: it knows the email from
`POST /student/verify-reset/<token>` and logs in with the password just chosen, falling back to the
login page if that fails.

## 4. `GET /student/google_temp_info` answers outside the envelope

Returns `{status, email, name}` at the top level, not under `data`. The SPA reads it with `api.raw.get`.
It is the only way a brand-new Google user (no JWT yet, only the Google session proof) can learn their
email for `/complete-registration`, because the `/student/onboard/:email` redirect cannot carry it.

## 5. Pending users: what already works

`GET /student/users/me` accepts pending accounts (`token_required_allow_pending`), so the foundation's
`login()` and a page reload both keep a pending user in the session store. `/complete-registration`
reads the email from there, falling back to `?email=`, then to `google_temp_info`.

## 6. Comment endpoints disagree on field names

List, create and reply responses use `has_liked` in some and `liked` in others, and `is_you` in some and
`is_author` in others. `posts/comments/api.ts` (`normalizeComment`) maps them to one shape. Worth unifying.

## 7. AI refine needed an existing post id (fixed)

`refine` and `ask-learnora` are keyed by post id. Added `POST /posts/refine-draft` (`{title, text_content, instructions?}`, same SSE stream, saves nothing), so the composer now has "Refine with AI". Ask Learnora stays post-only.

## 8. `PATCH /posts/<id>/edit` ignored `resources` (fixed on the backend)

Editing a post silently dropped resource changes. `routes/student/posts/crud.py` now replaces `resources` and
reports it in `changes`. Test: `tests/integration/test_posts_crud_routes.py::test_owner_replaces_resources`.

## 9. Smaller payload mismatches

- `GET /posts/tags/<tag>` returns `excerpt` as the full body, so the card truncates it client-side.
- Search results had no `user_interactions` (**fixed**: `search_service.search_posts` takes `viewer_id` and adds them; test `test_results_carry_the_viewers_bookmark_state`). Result cards now show like and bookmark buttons, and the two post-bearing search queries live under `postKeys.list` so the optimistic cache patch reaches them.
- `/search/posts` filters by `type`; `/search/unified` uses `post_type`. The SPA uses unified for all tabs.
- Timestamps are naive UTC; the SPA treats them as UTC.

## 10. Not built, with reasons

| Item | Why |
| --- | --- |
| `GET /bookmarks/stats` | The first list page already returns `total` and `folders`. |
| Post options-menu, quick-view and metrics endpoints | No screen in the plan uses them. |

## 11. Checked against a real backend, and what was not

Browser runs against the local Flask stack (Chromium, 414px): register/verify/complete/forgot/reset,
onboarding (questionnaire with the study-schedule grid, then suggestions), feed (like, bookmark, filters,
"Load more" from 20 to 30 posts), post detail and comments, composer create/edit/delete, search (tabs,
suggestions dropdown, history, like on a result card), tags, bookmark folders. Also real: bookmark notes (add, reload, clear), a comment with an attachment (shown, then removed through edit and confirmed after reload), and the composer's refine dialog reaching `refine-draft` (shows the server's "No AI provider is currently available"). **Not exercised against a real
backend:** a successful AI rewrite (no LLM configured), Cloudinary uploads (the attach button and upload flow, including waiting for an in-flight upload, are MSW-tested), real Google sign-in, production emailed
links (the prefix fix is covered by backend unit tests only). Those are covered by MSW tests.

Suggestions match by prefix (`ilike 'q%'`), so a query like "calc" shows nothing unless a title or username starts with it.

## 12. Dependency audit

`npm audit` reports 3 high findings, all `path-to-regexp` via `@vercel/config` (a build-time tool). `npm audit
--omit=dev` finds 0. The only fix offered is a breaking downgrade of `@vercel/config`, so it is left alone.
