# StudyHub — Peer Academic Collaboration Platform

[![Unit Tests](https://github.com/Devpaul-01/StudyHub/actions/workflows/unit-tests.yml/badge.svg)](https://github.com/Devpaul-01/StudyHub/actions/workflows/unit-tests.yml)
[![Integration Tests](https://github.com/Devpaul-01/StudyHub/actions/workflows/integration-tests.yml/badge.svg)](https://github.com/Devpaul-01/StudyHub/actions/workflows/integration-tests.yml)

**Status:** Actively in development. Core features — auth, feed, bookmarks, threads, homework, AI assistant, real-time presence — are deployed and working well; I'm still fixing bugs and implementing new features. Known gaps and planned improvements are documented rather than hidden.

**Live:** [https://studyhub-two-psi.vercel.app/](https://studyhub-two-psi.vercel.app/)

Try this:
- Sign up and complete onboarding to see compatibility-ranked matches
- Post a question, then use the post AI action menu to ask questions about the post
- Create a thread and `@mention` Learnora to see the AI reply with thread context
- Check the leaderboard, then look at your own rank card — the ranked list is cached, your row never is

StudyHub is a peer-to-peer academic platform for a university student body, built around one idea: reputation earned by helping other students should be the platform's actual currency, not a vanity number bolted onto a forum. It combines a Q&A/discussion feed, a connections-based social graph, private group chat (Threads), a homework help marketplace, and a multi-provider AI study assistant ("Learnora") into a single system where almost every feature either produces reputation, consumes it as a signal, or reinforces the behavior that generates it.

A student stuck on a problem set at 11pm has no reliable way to find a classmate who already understands the material, is online right now, and is willing to help — outside of scattered group chats with no structure, no accountability, and no way to reward the people who actually show up. StudyHub's bet is that peer tutoring is abundant but undiscoverable: every class has students who are strong in a subject and students who need help in that same subject, but there's no matching layer and no reputation signal for who's reliable. The product surfaces the right people to connect with (department, subject overlap, complementary skills, mutual connections), gives every helpful action a transparent point value, and wraps embedded AI tutoring directly around the connections graph instead of leaving students to coordinate over unrelated tools.

The backend is a Flask monolith on PostgreSQL (SQLAlchemy), with real-time features over Socket.IO, Cloudinary for media, Flask-Mail for transactional email, Firebase Cloud Messaging for push, and all AI calls routed through a self-hosted [llm-gateway](https://github.com/Devpaul-01/llm-gateway) instance (classified failover, key rotation, caching, and budgets now live there instead of in this codebase). Redis backs four structurally different roles across the app — the gateway client's cooldown state, WebSocket presence, distributed job locking, and durable background job queues — following a horizontal-scaling pass that moved every piece of previously single-process state onto Redis (see [Status & Recent Changes](#status--recent-changes)). The frontend is vanilla JavaScript (no framework) — a deliberate choice to keep the client lightweight and to force the backend API to be genuinely self-sufficient.

![Learnora responding live inside a group study thread, grounded in that thread's own conversation history](assets/product/thread-ai-mention.png)

---

## Why I Built This

Every university has the same quiet inefficiency: the person who could explain a concept in two minutes is somewhere in the same building, and there's no way to find them. Group chats are ephemeral and low-signal. Nobody gets credit for being the person who always answers. I built StudyHub to see what a campus looks like when helping is legible — when a marked-helpful answer or a login streak rolls up into something visible and comparable, and when an AI assistant is embedded directly in the places students are already working instead of living on a separate chatbot page.

I also used this project to go deep on things that don't show up in a typical CRUD app: a multi-provider AI layer resilient enough that a rate-limited key or a down provider degrades the feature instead of breaking it; a service/route architectural boundary enforced by CI rather than code-review convention; a reputation system with exactly one write path, after inheriting a version of the codebase where the same tier table existed in four places and quietly disagreed with itself at the boundaries; and, more recently, taking the app from a single-process assumption to something that runs correctly under multiple Gunicorn workers — closing the gap between "works locally" and "safe to actually scale horizontally."

---

## Highlights

- **A self-built multi-provider AI layer** — six LLM providers, four-way failure classification (bad key vs. down provider vs. bad model vs. non-retryable), Redis-shared cross-instance failover state, mid-stream provider switching, and a fully-functional non-AI fallback for one feature if every provider is down at once.
- **Horizontal scaling that's actually real**, not aspirational — WebSocket presence, distributed scheduler locking, and per-user rate limits all moved from process-local state to Redis-coordinated state, with `gunicorn -w N` now a safe deployment shape instead of requiring `-w 1`.
- **A CI-enforced architectural boundary** between HTTP concerns and business logic — not a convention, a static-analysis check (`scripts/check_layering.py`) that runs as the first CI step and fails the build.
- **A reputation system with one write path and an immutable audit ledger** — every point change is independently reconstructable from history, not trusted as a bare mutable counter.
- **Three genuinely different background-processing mechanisms**, chosen deliberately per problem: APScheduler with a fail-closed distributed lock for scheduled work, RQ for durable retryable jobs, and a bounded thread pool for latency-sensitive AI dispatch that doesn't need to survive a crash.
- **A shared-cache-plus-per-viewer-overlay pattern** on the leaderboard — the expensive part is computed once and cached; the identity-specific part (your rank, your connection to each name shown) is never cached and always fresh.
- **Refresh-token rotation with reuse detection and a genuine multi-tab grace window** — not just "rotate on use," but a real distinction between a legitimate multi-tab race and an actual stolen-token replay.

---

## Architecture

Flask API process(es), RQ worker process(es), and an in-process APScheduler all sharing one PostgreSQL database and one Redis instance used for four distinct purposes (cache, distributed locks, presence tracking, job queue). Services carry zero Flask dependency and are called identically from HTTP routes, WebSocket handlers, and background jobs.

```mermaid
flowchart LR
    Client[Browser] -->|HTTPS + cookies| API[Flask API<br/>routes → services → models]
    Client <-->|WebSocket| API
    API --> PG[(PostgreSQL)]
    API --> Redis[(Redis — cache, locks,<br/>presence, queues)]
    API --> AI[6 LLM Providers]
    Redis --> Worker[RQ Workers]
    API -.->|distributed lock| Sched[APScheduler<br/>5 cron jobs]
```

Full technical breakdown — request lifecycle, data model, AI pipeline, Redis roles, auth internals, and the horizontal-scaling refactor in detail — is in **[`ARCHITECTURE.md`](ARCHITECTURE.md)**.

## Background Processing

Five scheduled jobs (weekly + monthly leaderboard snapshots, denormalized-count reconciliation, activity-feed cleanup, stale-AI-conversation alert), each guarded by a Redis distributed lock so exactly one instance runs a given job on any tick — the one place in the app that deliberately fails *closed* rather than open, because duplicate execution is a worse outcome than a skipped tick. Two RQ-backed queues (`email_queue`, `maintenance_queue`) handle durable, retryable work off the request path. Full job-by-job detail, retry policy, and idempotency notes are in **[`BACKGROUND_JOBS.md`](BACKGROUND_JOBS.md)**.

## AI Architecture

Learnora is one AI infrastructure layer surfaced through five product moments (standalone chat, post Q&A, thread `@mentions`, meeting-notes generation, per-message actions), not five separate integrations. Every provider failure is classified — `KEY_FAULT`, `PROVIDER_TRANSIENT`, `BAD_MODEL`, or `NON_RETRYABLE` — before the system decides how to react, which is what stops a provider-wide outage from cooling a perfectly good API key for an hour. Failover state is Redis-shared across every running instance behind a fail-open kill switch. Full pipeline detail is in **[`ARCHITECTURE.md`](ARCHITECTURE.md#11-ai-architecture)**.

---

## Core Features

**Reputation & gamification as the connective layer.** Every meaningful contribution — a helpful answer, a marked solution, a completed homework help, a login streak — awards or deducts reputation through a single write path (`award_reputation()`), which also writes an auditable history row and can trigger a level-up notification. Reputation maps deterministically to one of five tiers (Newbie → Master) via one shared lookup table every other module reads from — replacing four independently-drifting copies of the same table that disagreed with each other at the boundaries. An 18-badge achievement system, weekly per-subject "champions," help streaks, and multi-scope leaderboards (global, department, connections-only, "rising stars") all sit on top of this same currency.

**A connections graph that gates messaging by design.** You cannot DM a stranger cold — a mutual-accept `Connection` is required first, enforced in the service layer rather than only the UI. High-compatibility requests (≥70% match score) auto-accept to reduce friction for good matches; lower-compatibility cold contact still clears a real request/accept flow. Blocking is encoded via an explicit `blocked_by_id` column rather than overloading requester/receiver, which is what keeps block state unambiguous.

**Threads — structured group chat with real moderation.** A thread can spawn from a post or stand alone, with roles (creator/moderator/member), join requests, and direct invites. Delivery status is three-state (sent → delivered → read), computed from live cross-instance presence, and only ever upgrades — never downgrades, even under concurrent races. A single shared authorization helper is the sole place that checks "is this membership privileged," used identically by the REST and WebSocket layers.

**A homework marketplace built on top of the connections graph.** A private `Assignment` becomes visible to a student's accepted connections the moment it's marked shared-for-help. Priority scoring (urgency × difficulty × status) is a pure function computed fresh on every read, never persisted as a side effect of simply viewing the list.

**Bookmarks that behave like a library, not a flat list.** Any post can be saved from the feed, the post page, or the profile's My Posts list into the user's own folders (a default `Saved` folder is created on demand, up to 50 folders per user), with optional notes and tags. Saving and unsaving are idempotent `PUT`/`DELETE` calls, so a retried request can't double-count; `Post.bookmark_count` and per-folder counts are updated atomically in `bookmark_service`. The Bookmarks section pages through results with a cursor and filters by folder, post type, tag, or search text.

**Learnora, embedded rather than standalone.** Reachable from a dedicated chat surface, thread `@mentions` (five distinct personas), per-post Q&A, and on-demand AI meeting notes — all through the same underlying multi-provider layer.

---

## Engineering Highlights

**A CI-enforced architectural boundary.** Business logic lives in a `services/` layer with zero Flask dependency; a `routes/` layer handles HTTP concerns only. Not a documented convention — `check_layering.py` runs as the first step of both CI workflows, statically parses every service file's AST, and fails the build if a service imports a Flask request-scoped object or reaches into `routes/`. Four narrow, individually-reviewed exceptions exist (listed in the script itself) for infrastructure that genuinely cannot work any other way — SocketIO handler registration reading `request.sid`/`.cookies`, and Flask-Limiter's own bootstrapping hooks — everything else is enforced with no exceptions. This is also what makes background jobs and WebSocket handlers able to call the exact same service functions the HTTP routes call.

**One reputation write path.** `award_reputation()` is the only function that ever touches `User.reputation`. It floors at zero, recomputes the tier from a single shared lookup table, and writes an auditable before/after history row in the same operation.

**Real horizontal scaling, not a single-process app pretending to scale.** WebSocket presence (multi-device aware, self-healing on read), the scheduler (Redis distributed lock, fail-closed by design), and per-user WebSocket rate limits all moved from process-local memory to Redis-coordinated state. `gunicorn -w N` with `N > 1` is a genuinely safe deployment shape now, not just an untested one.

**Atomic, race-safe counters.** Member counts and similar aggregates are updated via SQL-level atomic expressions — never a Python-side read-modify-write that would lose updates under concurrent requests.

**Delivery status computed from live presence, never downgraded.** A thread message's `sent → delivered → read` status is computed at send-time from whether recipients are actively viewing the thread, merely online, or offline — and enforced to only move forward, even under concurrent race conditions.

**Batched queries where N+1 would otherwise creep in.** Connection health, mutual-connection counts, and leaderboard rank data are all batch-loaded via `IN`-clause and `GROUP BY` queries across a full page of results, not per-row.

**Indexes matched to actual query shapes**, not just foreign keys — partial indexes that skip the terminal "read" state most thread messages settle into, composite indexes built for the specific unread-count query pattern, and Postgres-only expression indexes (gated by dialect, since SQLite has no equivalent) that make a reverse-direction duplicate connection request impossible to insert at the database level.

**A typed exception hierarchy with one centralized error handler.** Services raise typed errors (`ValidationError`, `NotFoundError`, `ConflictError`, `RateLimitedError`, and others); one Flask error handler turns all of them into the same response envelope, so no API consumer can tell which code path actually failed — and errors ≥500 route to Sentry along the way, with a PII scrubber stripping auth cookies and password fields by name before any event leaves the process.

**Notification delivery that never blocks the operation it's reporting on.** Every notification is a durable row written in the caller's transaction; the live WebSocket push and the phone push are queued and sent only after that transaction commits (dropped if it rolls back), wrapped so a failure is logged but never propagates, and phone pushes are delivered by a worker rather than in the request. The unread count is an indexed `COUNT(*)`, so it cannot drift from the rows.

**Three background-processing mechanisms, chosen deliberately, not interchangeably.** APScheduler with a Redis distributed lock for scheduled work where duplicate execution is a real correctness bug; RQ for durable, retryable work that needs to survive a process restart (email delivery); a bounded `ThreadPoolExecutor` for AI dispatch that needs to not block a WebSocket event loop but doesn't need queue durability.

**File uploads validated by construction, not by trusting the extension.** Every image upload is opened with Pillow, structurally verified, fully decoded, and re-encoded into a fresh buffer before ever reaching storage — the re-encode step is what strips any embedded polyglot payload, since the output bytes are freshly generated from decoded pixels, not copied from the original file.

---

## Stack

| Layer | Technology |
|---|---|
| Backend | Flask (Python), two-layer `services/` + `routes/` architecture |
| Database | PostgreSQL via SQLAlchemy |
| Real-time | Flask-SocketIO (threading mode), Redis-backed message queue for cross-instance pub/sub |
| AI | Self-built multi-provider layer — Gemini, Groq, Cohere, Cloudflare, Mistral, OpenRouter (Redis-backed cross-instance failover state) |
| Background jobs | APScheduler (Redis distributed locking) + RQ (Redis-backed durable queues) |
| Media storage | Cloudinary |
| Email | Flask-Mail, dispatched via an RQ job |
| Push notifications | Firebase Cloud Messaging |
| Auth | JWT access tokens (PyJWT) + DB-backed, hashed, rotating refresh tokens; Google OAuth via Flask-Dance |
| Error tracking | Sentry (fail-open, PII-scrubbed) |
| Frontend | Vanilla JavaScript |
| Testing | pytest, fakeredis + lupa (Lua scripting support for distributed-lock tests), freezegun |

---

## Running Locally

```bash
# Install application dependencies
pip install -r requirements.txt

# Set required environment variables (see below)
# No .env.example is checked in. config.py loads a .env file automatically, or export the
# variables listed below in your shell.

# Start the API (Flask + Socket.IO)
python app.py

# In a separate process: start an RQ worker
python worker.py

# Or, for a single combined process (API + in-thread worker + scheduler):
python start-all.py
```

The scheduler runs in-process inside `app.py`/`start-all.py` whenever `SCHEDULER_ENABLED=true`. `worker.py` refuses to start if `SCHEDULER_ENABLED` is also true in its own environment, to avoid a worker process silently joining the scheduler's distributed-lock race.

## Environment Variables

| Variable | Purpose |
|---|---|
| `SECRET_KEY` | Flask session/JWT signing secret |
| `DATABASE_NEW_URL` | PostgreSQL connection string (read as `DATABASE_URL`) |
| `REDIS_URL` | Redis connection string — backs cache, locks, presence, and RQ queues |
| `REDIS_SSL_INSECURE` | Opt-out flag to disable TLS cert verification for `rediss://` URLs behind a proxy that breaks hostname matching |
| `SCHEDULER_ENABLED` | Whether this process runs the APScheduler cron jobs |
| `RATE_LIMIT_ENABLED` | Toggles Flask-Limiter enforcement |
| `AI_PROVIDER_REDIS_STATE_ENABLED` | Kill switch for the Redis-shared llm-gateway cooldown state — falls back to per-process in-memory state |
| `LLM_GATEWAY_BASE_URL` | Base URL of your [llm-gateway](https://github.com/Devpaul-01/llm-gateway) instance (no `/v1` suffix — it's appended automatically) |
| `LLM_GATEWAY_API_KEY` | The project's gateway key, created via the gateway's `POST /admin/gateway-keys` API. This is the only AI credential StudyHub itself holds now |
| `LLM_GATEWAY_PROJECT_ID` | Optional — the gateway project id this key belongs to. Not sent on chat requests (the gateway derives the project from the key itself); kept for logging/diagnostics only |
| `LLM_GATEWAY_TEXT_MODELS` / `LLM_GATEWAY_VISION_MODELS` | Optional comma-separated `provider:model` override for the built-in text/vision fallback chains sent as the request's `fallback_models` |
| `LLM_GATEWAY_COOLDOWN_SECONDS` | Optional — how long `provider_manager` waits after a failed gateway call before trying again (default `20`) |
| `LLM_GATEWAY_TIMEOUT_SECONDS` / `LLM_GATEWAY_STREAM_TIMEOUT_SECONDS` | Optional request timeouts for non-streaming / streaming gateway calls (defaults `30` / `60`) |
| `LLM_GATEWAY_COOLDOWN_THRESHOLD` / `LLM_GATEWAY_FAILURE_WINDOW_SECONDS` | Optional — a gateway enters cooldown only after this many failures (default `3`) inside this window (default `10` s), so one timeout no longer takes it out for every user |
| `LLM_GATEWAY_STREAM_DEADLINE_SECONDS` | Optional — hard cap on one streamed Learnora reply (default `300`); a longer reply is cut off and offered as "Continue" |
| `AI_ARCHIVE_RETENTION_DAYS` | Optional — days a deleted Learnora conversation (and its Cloudinary files) is kept before the daily `ai_archive_purge` job removes it (default `30`) |
| `FLASK_ENV` / `APP_ENV` | Selects the config class (checked in that order); defaults to `production` |
| `ACCESS_TOKEN_HTTPONLY` | Whether the access-token cookie is JS-readable; governs whether a separate CSRF cookie is issued |
| `CORS_ALLOWED_ORIGINS` | Comma-separated allowed origins. Defaults to none (no cross-origin access); development uses `*`. **Production refuses to start with `*`** — credentials are enabled |
| `SESSION_COOKIE_SECURE` | Whether auth cookies are marked `Secure` (default `true` in production, `false` elsewhere). Production refuses to start with it off |
| `RATE_LIMIT_STORAGE_URI` | Flask-Limiter storage. Defaults to `memory://` in development; in production it falls back to `REDIS_URL` when unset. **Production refuses to start with in-memory storage** while rate limiting is enabled (counters are per process, so extra instances multiply the limits). Per-account/per-email limits always use Redis |
| `LEARNORA_BOT_USER_ID` | User ID of the Learnora bot account. Thread AI replies are disabled while it is `0` or unset |
| `THREAD_MSG_RATE_MAX` / `THREAD_MSG_RATE_WINDOW` | Per-user thread-message cap over a window in seconds (defaults 30 / 60) |
| `THREAD_AI_ACTION_RATE_MAX` / `THREAD_AI_ACTION_RATE_WINDOW` | Per-user thread AI-action cap over a window in seconds (defaults 10 / 300) |
| `SENTRY_RELEASE` | Optional release tag (e.g. a git SHA) attached to Sentry events |
| `PUBLIC_BASE_URL` | **Required in production, must be `https://`.** Origin used to build emailed verification/reset links — never taken from request headers, so a forged `Host`/`X-Forwarded-Host` cannot redirect those links. Falls back to `CURRENT_URL` when only that is set; in development it falls back to the request host |
| `CURRENT_URL` / `PORT` | Base URL used by other features (default `http://127.0.0.1:5001/`) and the listen port (default 5001) |
| `SENTRY_DSN` | Optional — error tracking is fully fail-open if unset |
| `FIREBASE_CREDENTIALS_PATH` | Path to the Firebase service-account JSON (default `firebase-credentials.json`). Needed by the web app **and the worker** to send push notifications; without it push is simply off |
| `FIREBASE_WEB_API_KEY`, `FIREBASE_PROJECT_ID`, `FIREBASE_MESSAGING_SENDER_ID`, `FIREBASE_APP_ID`, `FIREBASE_VAPID_KEY` | Web push client config (all required; `FIREBASE_AUTH_DOMAIN` and `FIREBASE_STORAGE_BUCKET` optional). Injected into the page and the service worker by the server; the Push Notifications toggle is not shown unless these are set |
| Cloudinary / Flask-Mail credentials | Media storage and email integrations |

## Testing

```bash
pip install -r requirements-test.txt
pytest
```

`pytest.ini` sets `testpaths = tests/unit tests/integration`, so a bare `pytest` run collects and runs both suites together (1,440 passing as of this writing: 650 unit and 790 integration, plus 2 skipped). Both run against an in-memory SQLite database and `fakeredis`. A root-level `conftest.py` sets placeholder environment variables before test collection, since `config.py` validates `SECRET_KEY`/`DATABASE_NEW_URL` at import time. `distributed_lock.py`'s Lua-scripted release is tested against real Lua execution via `fakeredis` + `lupa`, not mocked around. `freezegun` backs deterministic time-dependent tests (streaks, token expiry, cooldown windows).

Opt-in coverage that needs more than SQLite and fakeredis:

- **PostgreSQL concurrency tests** (`tests/integration/test_leaderboard_concurrency.py`, alongside `test_profile_concurrency.py`) cover row locks and genuinely concurrent transactions: reputation awards, snapshot runs and cache-invalidation races. They are skipped unless `TEST_DATABASE_URL` is a PostgreSQL URL.
- **Frontend tests** live in `tests/js` and run under pytest through `tests/unit/test_frontend_js.py` (or directly: `node --test tests/js/*.test.mjs`). The leaderboard events tests drive the real modules under jsdom (`npm install --prefix tests/js`) and are skipped when jsdom is not installed.

Test coverage is still growing — more tests, across both the unit and integration suites, are planned as coverage gaps are identified.

### Database migrations

Alembic (through Flask-Migrate) manages schema changes: run `flask db upgrade` after pulling. The authentication/onboarding migration (`c3a1d94e7b52`) is idempotent, so it is safe on a database built from the current models and on an older one: it replaces raw one-time tokens with hashed ones (outstanding reset/verification links are discarded), drops columns that were never read, and adds `users.google_id` when missing. Only a few tables are migration-managed so far; a baseline for the rest of the schema is still open.

### Running Just the Unit or Integration Suite

```bash
pip install -r requirements-test.txt
pytest tests/unit          # unit suite only
pytest tests/integration   # integration suite only
```

The integration suite exercises flows across real service boundaries rather than mocking them out. As with the unit suite, it runs against an in-memory SQLite database and `fakeredis` rather than live PostgreSQL/Redis instances.

### CI

Both suites run automatically on every push and pull request to `main` via GitHub Actions — two independent workflows, `.github/workflows/unit-tests.yml` and `.github/workflows/integration-tests.yml`, each installing its own dependencies and running against SQLite + fakeredis exactly as described above (the unit job on Python 3.12, the integration job on 3.11). Each workflow also runs `scripts/check_layering.py` as its first step, before dependencies are even installed, so a services/ → routes/ layering violation fails the build immediately rather than surfacing later as a test failure. No Postgres or Redis service containers, no real AI provider calls, no real RQ worker process. Coverage is reported for both jobs; the integration job additionally uploads a `coverage.xml` artifact. See the badges at the top of this file for current build status.

### Measured behavior

`benchmarks/` holds standalone harnesses that run against the real source (not reimplementations) and write raw JSON for every run; `benchmarks/reports/SUMMARY.md` is the entry point. Each concurrency experiment includes a deliberately naive control, which is what shows the harness can detect the race it is looking for.

| Experiment | Result |
|---|---|
| Distributed lock mutual exclusion | 0 overlapping holders across 90 trials at up to 25 processes; the naive GET-then-SET control produced up to 4,750 |
| Lock fail-closed under Redis outage | 30/30 correctly refused the lock across 3 failure shapes (dead port, `ConnectionError`, `TimeoutError`) |
| AI error-classifier boundaries | 37/37 constructed cases pass. The first run found 36/37 (an underscore-joined `model_not_found` code misclassified as non-retryable); the regex was fixed and regression tests added |
| Atomic Redis `INCR` counter (a since-retired unread counter's increment; see `benchmarks/reports/M7_atomic_counter.md`) | 0 lost updates across 15 trials at up to 100 processes; the naive read-modify-write control lost a median 63% at N=100 |

These prove behavior against constructed inputs and a real Redis, not against live providers or production load. The reports state each experiment's limits, including the reduced concurrency ceiling on the counter test.

## Deployment

**Learnora streaming and worker capacity.** Each in-flight Learnora reply is a long-lived SSE response that holds one worker slot for up to `LLM_GATEWAY_STREAM_DEADLINE_SECONDS`. With sync Gunicorn workers that makes concurrent chats compete with every other request, so run the API with threaded or async workers (for example `gunicorn -k gthread -w <cores> --threads 16 --timeout 330`, keeping `--timeout` above the stream deadline) and size `workers x threads` for the number of simultaneous chats you expect plus normal traffic. Per-conversation turn locks and the daily quota live in Redis/the database, so they hold across workers.

`Procfile` runs `python start-all.py` — the combined entry point (API + in-thread RQ worker + in-process scheduler) suited to a single-dyno-style deployment. For a topology with independent worker scaling, run `app.py` under Gunicorn and one or more standalone `worker.py` processes separately instead; both entry points share the same application factory and neither modifies the other's behavior.

---

## Status & Recent Changes

**Most recent work: bookmarks.** Bookmark logic moved out of the routes into a dedicated `bookmark_service`, and the routes are now a thin layer over it. Single-post saving uses idempotent `PUT`/`DELETE /posts/<id>/bookmark`; the older toggle endpoints remain as compatibility wrappers. Feed, post, and My Posts payloads now carry `bookmark_count` and `bookmarked`, and the feed shell has a Bookmarks section with an optimistic toggle that keeps every rendered copy of a post in sync. Covered by new integration tests; endpoint details are in [`API_REFERENCE.md`](API_REFERENCE.md).

Development is ongoing: core features work, and the focus now is fixing bugs and implementing new features.

This project went through a deliberate horizontal-scaling pass: WebSocket presence tracking, the scheduler's execution guarantee, and per-user WebSocket rate limits all moved from process-local memory to Redis-coordinated state, and HTTP-layer rate limiting (previously scaffolded but unused) is now fully wired via Flask-Limiter. `gunicorn -w N` with `N > 1` is a supported deployment shape as a result — previously this required `-w 1` specifically to avoid the scheduler and presence-tracking bugs that state fragmentation would otherwise cause. The full before/after is documented in [`ARCHITECTURE.md` §20](ARCHITECTURE.md#20-what-changed-the-horizontal-scaling-refactor).

Two things remain process-local, and they're not the same case. Typing-indicator dedup bookkeeping and the raw thread/notification broadcast mechanics needed no migration at all — the broadcast is already cross-instance correct via Socket.IO's Redis-backed message queue, and typing dedup only suppresses a redundant client-side re-emit. Separately, and explicitly flagged as such in the code's own migration notes: the rate limiter gating Learnora's auto-reply-without-`@mention` behavior is still a genuine, working, process-local sliding-window limiter that hasn't been migrated yet — a real (if narrow) instance of the class of bug this whole refactor was meant to close, still outstanding for that one limiter. There's also a legacy general-purpose WebSocket manager that still handles some non-messaging broadcasts alongside a newer, purpose-built manager that owns all direct-message delivery — an intentional interim state from an in-progress migration.

An honest current gap: cross-domain search runs on unindexed `ILIKE` pattern matching rather than the `SearchIndex` table reserved for it. Full detail in [`ARCHITECTURE.md` §5.6](ARCHITECTURE.md#56-two-honest-gaps-tables-that-exist-but-arent-load-bearing).

The study-sessions and study-buddy features (live collaborative sessions, scheduled sessions, and preference-based study-partner matching) have been removed from `main` for now.

---

## Project History

StudyHub has been under active development since JANUARY 2025 . The current git history was reinitialized to establish a clean commit structure; earlier development predates the current repository.

---

## Project Links

- **Live:** [https://studyhub-two-psi.vercel.app/](https://studyhub-two-psi.vercel.app/)
- **Architecture:** [`ARCHITECTURE.md`](ARCHITECTURE.md)
- **Product Overview:** [`PRODUCT_OVERVIEW.md`](PRODUCT_OVERVIEW.md)
- **Background Jobs:** [`BACKGROUND_JOBS.md`](BACKGROUND_JOBS.md)

## License

[MIT](LICENSE)
