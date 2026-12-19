# Agent A (Entry & Community): backend gaps and plan corrections

Findings from reading the backend and running it. Each says what was observed, the effect on the
SPA, and what the SPA does meanwhile. Nothing here was worked around with an invented endpoint.

## 1. Emailed links and Google failure redirects gain an `/api` prefix in production (blocker for email flows)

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

## 2. `POST /student/onboard/<email>` is a questionnaire, not "pick a username and password"

Plan section 14 and the redirect table treat `/student/onboard/:email` as the complete-registration step.
The route saves department, class level, subjects, learning style, study preferences, help/strong
subjects, schedule and session length, then (for a registering user) moves the account on. Choosing a
username and password is `POST /student/complete-registration`. Onboarding is explicitly optional there.

**SPA meanwhile.** The redirect goes to `/complete-registration` as the plan says. The questionnaire has
no screen in the plan, so new users currently skip it. Decision needed from the lead (see PR notes).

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
