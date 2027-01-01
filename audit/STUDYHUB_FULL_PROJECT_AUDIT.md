# StudyHub: audit

Date: 1 January 2027. Auditor: a single engineering agent. Branch audited:
`feat/studyhub-react-shared-foundation` at `38447a1`.

## Scope and method

* Ran the existing suites before changing anything, including the integration suite on PostgreSQL.
* Sent 9,530 hostile requests to 286 URL rules (bad JSON, NUL bytes, huge numbers, wrong types).
* Probed every id-taking route as one user against another user's data.
* Counted database queries per list endpoint on seeded and bulk data.
* Uploaded oversized files, started and stopped the real process, opened 16 pages at 1280px and 360px.
* Compared branches, read CI history, ran `pip-audit` and `npm audit`, searched Git history for secrets.

## Baseline before changes

| Check | Result |
|---|---|
| Backend unit | 947 passed |
| Integration, SQLite | 1872 passed, 63 skipped |
| Integration, PostgreSQL | 1928 passed, 2 skipped, **1 failed, 4 errors** |
| Web typecheck, lint, build | Passed |
| Web unit tests | 620 passed |
| Browser tests, local (`DB_SSLMODE=disable`) | 83 passed |
| Browser tests, GitHub Actions | **Failing**: the test backend could not start |
| `flask db upgrade` on an empty database | **Fails** |

## Severity

P0 active loss or exposure of data; P1 blocks a safe release; P2 user-visible defect or reliability
risk; P3 limited impact; P4 cosmetic or housekeeping. No P0 was found.

## Findings fixed (detail in the remediation report)

| ID | Sev | Finding |
|---|---|---|
| F-01 | P1 | 24 analytics fixes on `main` were missing from the React branch, which also no longer merged cleanly into `main` |
| F-02 | P1 | No working way to build a new database |
| F-03 | P1 | Browser tests had been failing on GitHub, so they protected nothing |
| F-04 | P2 | About 22 routes answered 500 to malformed input |
| F-05 | P2 | Homework accepted any attachment URL or shape |
| F-06 | P2 | Uploads above 16 MB failed with 500 although 25 MB and 50 MB are allowed |
| F-07 | P2 | Text typed just after a new Learnora chat opened could be lost |
| F-08 | P2 | `start-all.py` ignored SIGTERM and SIGINT |
| F-09 | P3 | Four list endpoints ran one query per row |
| F-10 | P3 | PDF reading used the abandoned PyPDF2 |
| F-11 | P3 | Tests that could only pass on SQLite hid PostgreSQL behaviour |
| F-12 | P3 | Alembic's logging setup silenced application loggers when run in-process |
| F-13 | P4 | One rate-limit test failed about one run in eight on SQLite |

## Open findings

| ID | Sev | State | Finding, evidence and recommendation |
|---|---|---|---|
| O-1 | P1 | Confirmed, needs your decision | **Production runs the Werkzeug development server.** `Procfile` runs `start-all.py`, which passes `allow_unsafe_werkzeug=True`. Use `gunicorn -k gthread -w 1 --threads 50 wsgi:app` (started locally and a websocket connected). The worker and scheduler that `start-all.py` starts would need their own process. |
| O-2 | P3 | Confirmed, unfixed | `POST /api/track-visit` returns 500: table `visitor_logs` is in no model or migration. The plan calls the endpoint obsolete. Remove it, or add the table. |
| O-3 | P2 | Partially fixed | The Alembic history still cannot upgrade an empty database. `flask init-db` covers new installs. A squashed baseline migration is the full fix. |
| O-4 | P1 | Not verified | **Supabase row level security.** No migration or code enables it, and SQLAlchemy creates tables with it off. If the Supabase data API is enabled for the `public` schema, anyone holding the anon key could read or write those tables. Check the security advisors in the Supabase dashboard before release. |
| O-5 | P3 | Open | Python advisories with no fixed version listed: bleach 6.4.0 (GHSA-g75f-g53v-794x), Pillow 13.0.0 (CVE-2026-137940). Exploitability here was not analysed. |
| O-6 | P4 | Open | Three high npm advisories in Vercel build tooling (`path-to-regexp`). The fix is a breaking upgrade. Production dependencies report none. |
| O-7 | P3 | Product gap | No change password, change email or delete account. |
| O-8 | P4 | Open | `/posts` has no route, and the not-found page has no level-one heading. Learnora replies show Markdown as plain text. |
| O-9 | P3 | Reported by the handoff, not re-checked | Help requests notify only connections whose subjects match; offer-help ignores its message; assignment status and feedback text are barely validated. |
| O-10 | P4 | Open | The analytics page has no manual refresh; `main`'s old page did. |
| O-11 | P4 | Open | A Redis dump (1.2 KB of job metadata, no credentials or addresses found) remains in the history of an agent branch. |
| O-12 | P4 | Open | The web build publishes source maps. The repository is public, so this adds little exposure. |

## Security review

Checked and found sound: ownership and membership checks on id routes (no other user's private data
read or changed); socket handler authorisation; onboarding requires proof of email ownership; CSRF on
cookie requests; socket CORS follows the allow list; production configuration refuses missing Redis,
HTTPS, CORS and secure-cookie settings; no `dangerouslySetInnerHTML` in the web app; no live secrets
matched in Git history.

Not done: third-party penetration test, dependency code review, Supabase policies (O-4), abuse testing
of rate limits across several instances, and secret-scanning beyond common key patterns.

## Not tested

Real Vercel, Railway, Supabase, Cloudinary, AI provider, Google OAuth, email and push; load and soak;
browsers other than Chromium; screen readers; a visual review of dark mode; migrations against a copy of
production data.
