# StudyHub: project inventory

Taken on 1 January 2027 from branch `eng/production-readiness` (commit `26812ff`), which starts at
`feat/studyhub-react-shared-foundation` (`38447a1`) and includes `main` (`f726a53`).

## Architecture

| Layer | What is there |
|---|---|
| Web app | React 19, Vite, TanStack Query, React Router, in `frontend/`. Built for Vercel (`frontend/vercel.ts`) |
| API | Flask (`create_app()` in `app.py` returns `(app, socketio)`), 296 URL rules. Built for Railway (`Procfile`: `python start-all.py`) |
| Real time | Flask-SocketIO, threading mode. Server-sent events for AI replies |
| Data | PostgreSQL (Supabase) through SQLAlchemy; 50 tables; Alembic migrations |
| Cache, queue, limits | Redis: cache, RQ jobs, Flask-Limiter, provider state |
| Scheduled work | APScheduler and an RQ worker, started inside `start-all.py` |
| Layering | `services/` must not import `routes/` or request objects (`scripts/check_layering.py`) |

Browser requests go to `/api/*` on the Vercel origin and are rewritten to Railway, so session cookies are
first party. Socket.IO, streaming and large uploads go straight to Railway with a five-minute token.

## API surface (URL rules per blueprint)

| Area | Blueprints (rules) |
|---|---|
| Auth and onboarding | student_auth (18), google (4) |
| Posts | posts_crud (20), posts_comments (9), posts_bookmarks (15), posts_discovery (4), posts_ai (4), student_search (17) |
| Connections and help | connections_crud (23), _blocking (3), _discovery (6), _compatibility (1), _health (6) |
| Threads | threads_crud (11), _membership (16), _messaging (7), _discovery (7), _ai (2) |
| Messages and notifications | student_messages (16), student_notifications (8) |
| Growth and AI | student_profile (24), student_homework (20), learnora (10), student_leaderboard (11), student_badges (8), student_reputation (5), student_analytics (9) |
| Admin and app | admin (8), app (4) |

Full endpoint documentation: `openapi.yml`, `API_REFERENCE.md`. The screen-by-endpoint map is in
`STUDYHUB_PARALLEL_IMPLEMENTATION_PLAN.md`.

## Web app routes

`/`, `/login`, `/register`, `/verify-email/:token`, `/forgot-password`, `/reset-password/:token`,
`/complete-registration`, `/onboarding`, `/posts/new`, `/posts/mine`, `/posts/:postId`, `/posts/:postId/edit`,
`/bookmarks`, `/tags`, `/tags/:tag`, `/search`, `/connections`, `/connections/help/:requestId`, `/threads`,
`/threads/new`, `/threads/:threadId`, `/threads/:threadId/settings`, `/messages`, `/messages/:partnerId`,
`/notifications`, `/notifications/settings`, `/u/:username`, `/profile`, `/settings`, `/homework`,
`/activity`, `/learnora`, `/learnora/:conversationId`, `/leaderboard`, `/badges`, `/reputation`,
`/analytics`, `/admin`.

## External services

| Service | Used for | Verified against the real service? |
|---|---|---|
| Supabase PostgreSQL | Database | No (local PostgreSQL 16 only) |
| Supabase Storage | File storage (`services/storage.py`, service-role key, server side) | No |
| Cloudinary | Images and post attachments | No (fake server) |
| LLM gateway | All AI features | No (fake gateway) |
| Google OAuth | Sign in with Google | No |
| SMTP | Verification and reset mail | No (fake server) |
| Firebase Cloud Messaging | Push notifications | No |
| Sentry | Error reporting | No |
| Redis (managed) | Cache, queue, limits | No (local Redis) |
| Vercel, Railway | Hosting | No |

## Dependencies

* Python (`requirements.txt`): Flask and extensions, SQLAlchemy < 2.1, PyJWT, redis, rq, apscheduler,
  bleach, Pillow, numpy, pandas, docx2txt, pypdf, cloudinary, firebase-admin, gunicorn, eventlet,
  sentry-sdk, psycopg2. Most are unpinned.
* JavaScript: `frontend/package.json` with a lock file.

## Environment variables (names only)

Details and defaults are in `STUDYHUB_ENVIRONMENT_AND_DEPLOYMENT.md`.

* Core: `SECRET_KEY`, `FLASK_ENV`, `APP_ENV`, `DATABASE_NEW_URL`, `DATABASE_URL`, `DB_SSLMODE`, `REDIS_URL`, `PORT`
* Web: `CORS_ALLOWED_ORIGINS`, `PUBLIC_BASE_URL`, `CURRENT_URL`, `TRUSTED_PROXY_COUNT`, `SESSION_COOKIE_SECURE`, `ACCESS_TOKEN_HTTPONLY`, `CSP_ENFORCE_SCRIPT_SRC`
* AI: `LLM_GATEWAY_*`, `LEARNORA_BOT_USER_ID`, `AI_ARCHIVE_RETENTION_DAYS`, `AI_PROVIDER_REDIS_STATE_ENABLED`
* Mail, auth, files: `MAIL_*`, `GOOGLE_*`, `CLOUDINARY_*`, `SUPABASE_URL`, `SERVICE_ROLE_KEY`, `UPLOAD_FOLDER`, `POST_RESOURCE_ALLOWED_HOSTS`, `FIREBASE_CREDENTIALS_PATH`, `MAILCHIMP_*`
* Operations: `SENTRY_DSN`, `SENTRY_RELEASE`, `SCHEDULER_ENABLED`, `RATE_LIMIT_*`, `THREAD_*`, `REDIS_*`, `SEED_BADGES_ON_STARTUP`
* Web build: `API_ORIGIN`, `VITE_DIRECT_API_ORIGIN`
* Tests: `TEST_DATABASE_URL`, `E2E_*`, `PW_CHROMIUM_PATH`

## Features

"Working" means the automated tests pass against a local backend (PostgreSQL, Redis, fake external
services). It does not cover the real external services or a deployed environment.

| Feature | Frontend | Backend | Tests | Status |
|---|---|---|---|---|
| Registration, sign-in, reset, verification | `features/auth` | student_auth | integration `test_auth_*`, e2e auth, writes-signup | Working (real email not verified) |
| Google sign-in | button on auth pages | google | integration callback test | Not verified |
| Onboarding | `auth/onboarding` | auth, connections onboarding | integration, e2e writes-signup | Working |
| Feed, posts, comments, reactions | `feed`, `posts` | posts_* | integration `test_posts_*`, e2e writes-posts/comments | Working |
| Bookmarks, tags, search | `posts`, `search` | bookmarks, search | integration, unit tests | Working |
| AI refine / ask on posts | `posts` | posts_ai | integration with fake gateway | Working with fake gateway; real AI not verified |
| Connections and help requests | `connections` | connections_* | integration, e2e writes-social | Working with issues (see O-9) |
| Study threads (rooms) | `threads` | threads_* | integration, e2e writes-threads-block | Working |
| Direct messages | `messages` | messages + sockets | integration websocket tests, e2e writes-social | Working |
| Notifications | `notifications` | notifications | integration, e2e | Working |
| Push notifications | settings screen | push jobs | integration with fakes | Not verified |
| Profile and settings | `profile`, `settings` | profile | integration, e2e profile, settings | Working with issues (no change password/email/delete account) |
| Avatar and file uploads | composer, chat, settings | storage | integration with fakes | Working with fakes; real storage not verified |
| Homework and activity | `homework` | homework | integration, e2e homework | Working |
| Learnora AI tutor | `learnora` | learnora | integration, e2e learnora | Working with fake gateway; real AI not verified |
| Leaderboard, badges, reputation | `progress` | leaderboard, badges, reputation | integration, e2e progress | Working |
| Analytics | `progress/analytics` | analytics | integration, e2e progress | Working |
| Admin moderation | `admin` | admin | integration, e2e writes-posts-admin | Working |
| Background jobs and scheduler | none | `services/jobs`, `scheduler.py` | unit, integration | Working in tests; long-running behaviour not verified |
| Marketing pages (`/demo`, `/features`) | none | routes remain | none | Partially implemented (deferred by the migration plan) |
| Visit counter (`/api/track-visit`) | none | app | rate-limit test only | Broken on a model-built database (see O-2) |

## Vanilla JS to React migration

The static JavaScript and templates are removed on this branch. The plan marks the following as not built:
the marketing pages, the visit counter, and a few duplicate or unused endpoints (connections details,
online counts, thread stats and department listings; see `docs/handoff/b-status.md`). The old analytics
dashboard on `main` also had a manual refresh (`?refresh=1`) that the React page does not offer.
This was checked from the plan, the handoff notes and the tests, not by running the old and new
interfaces side by side.
