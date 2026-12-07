# StudyHub — System Architecture

**Scope:** Backend architecture reference. Covers runtime topology, request lifecycle, data model, AI infrastructure, background processing, caching, and the horizontal-scaling work that took the app from a single-process assumption to a Redis-coordinated multi-instance one.

**A note on currency:** parts of this document describe subsystems (WebSocket presence, distributed scheduler locking, HTTP rate limiting) that a previous version of this project's own README described as future work or single-process-only. That refactor has since shipped in the code. Where it's relevant, this document says so explicitly rather than silently presenting the new state as if it had always been there — see §20 for the specific before/after. The AI layer went through a second, separate migration after that: §11 below describes the current state, where every AI call is routed through a self-hosted [llm-gateway](https://github.com/Devpaul-01/llm-gateway) instance rather than this codebase talking to six vendor SDKs directly.

---

## 1. What StudyHub actually is, architecturally

StudyHub is a Flask monolith — one Python codebase, one PostgreSQL database — that runs as up to three kinds of process:

- An **API process** (Flask + Flask-SocketIO), serving REST endpoints and WebSocket connections.
- **RQ worker processes**, consuming two Redis-backed job queues (email, maintenance) independently of API instance count.
- An **APScheduler instance**, embedded inside the API process, firing five cron-scheduled jobs.

All three can run as one combined process (`start-all.py`, for a single small deployment) or as genuinely separate deployables (`app.py` under Gunicorn + one or more standalone `worker.py` processes) — see §3 for how the code enforces that these two modes don't collide with each other.

It is not a distributed system in the sense of independently-deployable services with their own datastores — there's one Postgres database and one Flask codebase. What makes it more than a typical CRUD monolith is what's layered on top: a classified AI call/retry engine that now talks to exactly one upstream — a separate, self-built [llm-gateway](https://github.com/Devpaul-01/llm-gateway) service that owns real provider failover across a dozen registered providers — Redis used for four structurally different purposes (cache, distributed lock, presence tracking, job queue) rather than one, and a horizontal-scaling pass that moved every piece of in-process state that needed to survive multiple instances into Redis, while leaving the state that's safe to keep local exactly where it was.

![StudyHub system architecture — client, perimeter, auth chain, application layer, async processing, real-time layer, data layer, and external services](assets/architecture/system-architecture.png)

```mermaid
flowchart TB
    subgraph Client["Client"]
        BROWSER[Browser<br/>Cookie auth: access_token / refresh_token / csrf_token]
    end

    subgraph API["API Process(es) — app.py under Gunicorn"]
        CORS[CORS + Security Headers]
        AUTH[Auth chain<br/>role_required decorator]
        ROUTES[Routes — ~325 route handlers<br/>Flask blueprints]
        SERVICES[Services — services/*.py<br/>zero Flask dependency, CI-enforced]
        WS[Flask-SocketIO<br/>message + thread WebSocket managers]
        SCHED[APScheduler<br/>5 cron jobs, Redis-locked]
    end

    subgraph Workers["RQ Worker Process(es) — worker.py"]
        W1[email_queue consumer]
        W2[maintenance_queue consumer]
    end

    subgraph Data["Data Layer"]
        PG[(PostgreSQL<br/>SQLAlchemy ORM — system of record)]
        REDIS[(Redis — 4 roles<br/>cache · locks · presence · job queue)]
    end

    subgraph External["External Services"]
        AI[Self-hosted llm-gateway<br/>OpenAI-compatible endpoint · 12 providers behind it]
        CLOUDINARY[Cloudinary — media storage]
        MAIL[Flask-Mail SMTP]
        FCM[Firebase Cloud Messaging]
        SENTRY[Sentry — error tracking, fail-open]
    end

    BROWSER -->|HTTPS + cookies| CORS --> AUTH --> ROUTES
    BROWSER <-->|WebSocket| WS
    ROUTES --> SERVICES
    SERVICES --> PG
    SERVICES --> REDIS
    SERVICES --> AI
    SERVICES --> CLOUDINARY
    WS --> SERVICES
    SCHED -->|distributed lock| REDIS
    SCHED -->|enqueue| REDIS
    REDIS -->|RQ jobs| W1
    REDIS -->|RQ jobs| W2
    W1 --> MAIL
    W1 --> PG
    W2 --> PG
    ROUTES -.->|fail-open| SENTRY
    WS -.->|FCM push| FCM
```

---

## 2. Runtime architecture — three deployables, one enforced boundary

The production topology is `app.py` (Gunicorn, N workers) plus one or more standalone `worker.py` processes. `start-all.py` exists for the case where running three separate deployables isn't practical (a single small VM, local dev) and combines all three roles into one process tree — but it doesn't replace the separated-process mode; both entry points share the exact same `create_app()` factory and neither modifies the other's behavior.

The interesting engineering here is not that a combined-process mode exists — it's how `start-all.py` avoids two specific footguns that a naive "just run everything in threads" implementation would hit:

**The worker inside `start-all.py` uses RQ's `SimpleWorker`, not the default `Worker`.** RQ's default `Worker` calls `os.fork()` to isolate each job. Forking a multi-threaded process (which this already is, once Flask-SocketIO's own background tasks are running) is a well-documented hazard — only the forking thread survives in the child process, silently corrupting anything else that was running. `SimpleWorker` processes jobs in-thread with no fork, which is correct specifically because this is a combined process; the dedicated `worker.py` entry point still uses the real forking `Worker`, because a dedicated worker process has no conflicting threads to protect.

**`worker.py` refuses to start if the scheduler is enabled in its own environment.** If a worker process also ran APScheduler, it would silently become an additional participant in the scheduler's lock race (§9) for zero benefit — every additional scheduler-enabled process is one more instance losing the lock on every tick. Rather than letting that happen quietly, `worker.py`'s `main()` checks `SCHEDULER_ENABLED` at startup and exits with a nonzero code and a loud log line if it's not explicitly `false`. This is caught at process boot, not discovered later from scheduler logs.

```mermaid
flowchart LR
    subgraph Prod["Production topology"]
        direction TB
        A1[app.py<br/>Gunicorn -w N] --> PG1[(Postgres)]
        A1 --> R1[(Redis)]
        WK1[worker.py<br/>process 1..M] --> R1
        WK1 --> PG1
        SCHED1[Scheduler<br/>runs inside every app.py instance] -.->|Redis lock| R1
    end
    subgraph Combined["Combined topology — start-all.py"]
        direction TB
        A2[Flask + SocketIO<br/>main thread] --> PG2[(Postgres)]
        A2 --> R2[(Redis)]
        WKT[RQ SimpleWorker<br/>background thread, no fork] --> R2
        SCHED2[Scheduler<br/>in-process] -.->|Redis lock| R2
    end
```

---

## 3. Request lifecycle

A representative authenticated write request — say, sending a thread message over REST rather than WebSocket, or creating a post — moves through the layers below. HTTP-layer concerns (auth, rate limiting, request parsing) live in the routes; everything past that is delegated to a service function with zero Flask dependency.

```mermaid
sequenceDiagram
    participant C as Client
    participant CORS as CORS / Security Headers
    participant RL as Flask-Limiter
    participant Auth as role_required() decorator
    participant Route as Route handler
    participant Svc as Service function
    participant DB as PostgreSQL
    participant Cache as Redis (cache_service)
    participant WS as WebSocket managers

    C->>CORS: HTTPS request + cookies
    CORS->>RL: Origin validated, security headers queued
    RL->>Auth: Rate-limit tier checked (per-user or per-IP)
    Auth->>Auth: Decode JWT, load User, check role
    Auth->>Route: g.current_user_id set, user object passed in
    Route->>Route: Parse/validate request body
    Route->>Svc: Call exactly one service function
    Svc->>DB: Query / mutate via SQLAlchemy session
    Svc->>Cache: Invalidate affected cache keys (fail-open)
    Svc-->>Route: Return typed result or raise typed AppError
    Route->>DB: db.session.commit() (route owns the transaction boundary)
    Route->>WS: Best-effort broadcast (never blocks the response)
    Route-->>C: JSON response
```

Three details matter more than the diagram alone shows:

**Services never commit.** By convention (and consistently followed — see the deliberate exceptions noted below), a service function mutates `db.session` but does not call `.commit()`. The calling route owns the transaction boundary, so several service calls inside one route can succeed or fail together as a single atomic unit. The two documented exceptions are `award_reputation()`'s dependents needing the commit split correctly across two known call sites when the commit was removed from the service (see §7), and `auth_service.record_login_and_commit()`, which commits internally because its own IntegrityError-retry logic needs to observe a real commit failure to detect the race it's guarding against.

**Authorization happens once, in one decorator, reused everywhere.** `role_required(*allowed_roles)` decodes the JWT, loads the user, and checks role membership. `token_required` (used by roughly 250 routes) is a plain alias for `role_required("student")`, defined this way specifically so every existing call site kept working unchanged when the role check was generalized — the fix went into how the decorator is *defined*, not into rewriting every route. `admin_required = role_required("admin", "system")` is the parameterized form used by the handful of admin-only routes. The same call also sets `g.current_user_id`, which the rate limiter's `user_or_ip_key()` reads without decoding the token a second time.

**Errors are typed, and there is exactly one place that turns them into HTTP responses.** Services raise `ValidationError`, `NotFoundError`, `AuthorizationError`, `ConflictError`, `RateLimitedError`, or `ExternalServiceError` (all subclasses of `AppError`, `errors.py`) instead of hand-building an error response dict inline. One `@app.errorhandler(AppError)` in `app.py` converts any of them into the same `{"status": "error", "message": ...}` shape the rest of the API already returns, and routes errors ≥500 to Sentry along the way. This means no API consumer can distinguish "a route hand-built this JSON" from "a service raised a typed exception" — the wire contract is identical either way.

---

## 4. Application layers

```
routes/         HTTP concerns only: parse request, call one service, shape response
  student/
    auth.py, posts/, connections/, threads/, homework_system.py, ...
services/       Business logic, zero Flask dependency
  *_service.py — one file per domain concern
models.py       SQLAlchemy ORM layer — the schema
extensions.py   Shared singletons: db, mail, redis_client
config.py       Environment-tiered configuration (Development/Testing/Production)
errors.py       Typed exception hierarchy
scheduler.py    APScheduler cron jobs
worker.py       RQ worker entry point
services/jobs/  RQ job bodies + retry policies
```

**The services → routes boundary is enforced by CI, not by convention.** A static-analysis script (`check_layering.py`, referenced throughout the service-layer docstrings) runs as the first step of both `unit-tests.yml` and `integration-tests.yml` — before dependencies are even installed — parses every file under `services/` at the AST level, and fails the build if a service module imports Flask's `request`/`session`/`g`, or reaches into `routes/`. The `routes/` rule has zero exceptions. The Flask-symbol rule has four, each named and individually justified in the script itself: three WebSocket modules (`websocket_threads.py`, `websocket_events.py`, `websocket_messages.py`) are allowed `request` alone, because they register `@socketio.on(...)` handlers directly and `request.sid`/`.cookies` there is Flask-SocketIO's connection identity, not business data; `rate_limit_service.py` is allowed `request`/`g`/`jsonify` because it configures Flask-Limiter's own request-scoped hooks (`key_func`, `request_filter`, the 429 error handler), which the extension's API requires. Every other service-layer docstring's "no Flask imports, no request/session/g" line is a checked invariant, not a style guideline someone might forget. This is what makes it safe for background workers (which have no HTTP request in flight at all) to call the exact same service functions the HTTP routes call: `homework_service.calculate_priority_score()`, `reputation_service.award_reputation()`, `badge_service.check_and_award_badge()` and dozens of others are equally valid to call from a route, a WebSocket handler, or an RQ job body, because none of them assume a Flask request context exists.

Dependency direction is one-way: `routes → services → models`. Services never import from `routes/`. Models never import from `services/` at module scope (one place needs a local, function-scoped import specifically to avoid a circular dependency — see `User.update_reputation_level()`, §7).

---

## 5. Data architecture

The schema has 53 SQLAlchemy models across identity, social graph, content, real-time chat, homework, gamification, AI, and moderation. Rather than one unreadable ER diagram, the domains that matter architecturally are broken out individually below.

### 5.1 Identity & auth

```mermaid
erDiagram
    User ||--o| StudentProfile : has
    User ||--o| OnboardingDetails : has
    User ||--o{ RefreshToken : "issues (family_id chains)"
    User ||--o{ PasswordResetToken : "requests"
    User ||--o{ EmailVerificationToken : "requests"
    RefreshToken ||--o| RefreshToken : "replaced_by"

    User {
        int id PK
        string email UK
        string username UK
        string google_id UK "nullable — NULL means password account"
        string pin "password hash; PENDING_VERIFICATION until a password is chosen"
        string status "pending_verification / pending_onboarding / approved / (suspended)"
        bool email_verified
        string role "student/admin/system"
        int reputation
        string reputation_level "Newbie..Master"
    }
    RefreshToken {
        int id PK
        int user_id FK
        string token_hash UK "SHA-256, raw value never stored"
        string family_id "groups a rotation chain"
        bool revoked "NOT NULL"
        int replaced_by_id FK
    }
    PasswordResetToken {
        int id PK
        int user_id FK "ON DELETE CASCADE"
        string token_hash UK "SHA-256 of the emailed token; 1 hour"
        datetime expires_at
        bool used "spent by one conditional UPDATE"
    }
    EmailVerificationToken {
        int id PK
        int user_id FK "ON DELETE CASCADE"
        string token_hash UK "SHA-256 of the emailed token; 5 hours"
        datetime expires_at
        bool used
    }
```

`StudentProfile` holds profile data only (name, department, class). It no longer keeps copies of the password hash, username or status — those live on `User` — and `OnboardingDetails` no longer duplicates the email. Both password-reset and email-verification tokens are stored hashed and spent atomically (§6). `OnboardingDetails.department` and `StudentProfile.department` are both written by the onboarding step (the profile copy feeds profile/discovery pages, the onboarding copy feeds matching).

`RefreshToken` is deliberately not a stateless JWT (unlike the access token, which still is). It's a DB-backed, hashed-at-rest, rotate-on-use credential with reuse detection — see §8 for the full mechanics. `google_id` is stored separately from `email` specifically to distinguish "an account already exists for this email, created via Google — safe to log in" from "an account already exists for this email, created via password — do not log in just because Google authenticated the same address," which closes an OAuth account-hijack path that a naive email-match would leave open.

### 5.2 Social graph — connections

```mermaid
erDiagram
    User ||--o{ Connection : "requester_id"
    User ||--o{ Connection : "receiver_id"
    User ||--o{ Connection : "blocked_by_id (nullable)"

    Connection {
        int id PK
        int requester_id FK
        int receiver_id FK
        string status "pending/accepted/blocked"
        int blocked_by_id FK "nullable, unambiguous blocker"
    }
```

Two Postgres-only expression indexes back this table, both created via raw `DDL` gated with `.execute_if(dialect="postgresql")` rather than `db.Index(postgresql_using=...)`, because the `LEAST()`/`GREATEST()` functions they use have no SQLite equivalent and would otherwise break `db.create_all()` under the test suite's SQLite backend:

- A **non-unique** index on `(LEAST(requester_id, receiver_id), GREATEST(...), status)` — serves every bidirectional "is there a connection between A and B" lookup without needing an `OR` over both column orderings.
- A **unique** index on just the normalized pair (no status column) — makes a reverse-direction duplicate row (`A→B` and `B→A` both existing) impossible to insert at the database level, closing a race where two users sending each other a request in the same instant could both pass the application-level "no existing connection" check and both `INSERT`. The route that creates connection requests catches the resulting `IntegrityError` and returns the same "already connected/pending" message the pre-check path already returns.

`blocked_by_id` is its own column rather than overloading `requester_id`/`receiver_id` to also mean "the blocker." An earlier design swapped those two columns on block to encode who blocked whom, which corrupted the original request history and made "is this blocked" checks elsewhere in the codebase disagree with each other under certain sequences — the explicit column removes the ambiguity by construction.

### 5.3 Threads — group chat

```mermaid
erDiagram
    Thread ||--o{ ThreadMember : has
    Thread ||--o{ ThreadMessage : contains
    Thread ||--o{ ThreadJoinRequest : has
    ThreadMessage ||--o{ ThreadMessageReaction : has
    ThreadMessage ||--o{ ThreadMessageReadReceipt : has
    ThreadMessage ||--o{ ThreadMessageAttachment : has
    ThreadMessage }o--o| ThreadMessage : "reply_to_id"
    Post ||--o| Thread : "spawns (nullable)"

    Thread {
        int id PK
        int creator_id FK
        int post_id FK "nullable — standalone or post-spawned"
        int member_count "denormalized, reconciled weekly"
        bool requires_approval
    }
    ThreadMember {
        int thread_id FK
        int student_id FK
        string role "creator/moderator/member"
    }
    ThreadMessage {
        int thread_id FK
        int sender_id "no FK — see note below"
        enum status "sent/delivered/read, upgrade-only"
        bool is_ai_response
        string ai_personality
    }
```

`ThreadMessage.status` is the three-state delivery indicator visible in the client (single/double/blue tick equivalent). It's computed at send time from live presence data (§10) and is enforced to only ever move forward — `mark_thread_read`'s bulk `UPDATE` is filtered to `status != 'read'`, so a `message_delivered` event racing against a `mark_thread_read` call for the same message can't downgrade a message that's already been marked read back to `delivered`.

`ThreadMessage` carries several partial and composite indexes chosen for the query shapes the code actually runs, not just one per foreign key: a composite `(thread_id, is_deleted, sent_at)` index for the main scroll query; a **partial** index on `status` that only indexes rows where `status != 'read'` (the terminal state most messages eventually settle into, which would otherwise bloat the index for no read-query benefit); a composite partial index scoped to non-deleted rows for the per-thread unread-count query; and a partial index on `ai_personality` that only covers non-null rows, since the overwhelming majority of messages are human, not AI.

### 5.4 Reputation & gamification

```mermaid
erDiagram
    User ||--o{ ReputationHistory : "every point change writes one row"
    User ||--o{ UserBadge : earns
    Badge ||--o{ UserBadge : "awarded via"
    User ||--o{ LeaderboardSnapshot : "weekly/monthly, written by scheduler"
    User ||--o{ WeeklyChampion : "read-only — see note below"

    ReputationHistory {
        int user_id FK
        string action
        int points_change
        int reputation_before
        int reputation_after
    }
```

`ReputationHistory` is an append-only ledger, not a mutable log alongside a counter. `User.reputation` is the current total, but every change to it goes through `award_reputation()` (§7), which locks the user row (`SELECT ... FOR UPDATE`) so concurrent awards cannot overwrite each other, and writes a `ReputationHistory` row in the same call whose `points_change` is the delta that was actually applied (so it is the real change even when the floor at zero engages). The total is therefore reconstructable by summing history rows. One-time awards (post-like milestones, solutions, helpful marks) carry an `idempotency_key` / are checked per related object, so repeating the triggering action cannot pay twice. `scripts/dedupe_reputation_awards.py` (dry-run by default) removes duplicates paid before that was enforced.

**Ranking.** Every leaderboard surface uses competition ranking (tied users share a rank, the next rank skips). The list, pagination, nearby window and viewer standing all read one windowed query (`_ranked_scores`), and snapshots use the same `RANK()` semantics. `rank_change` compares against all-time snapshots, so it is only reported on the all-time, all-department board.

`WeeklyChampion` is marked read-only above because, unlike `LeaderboardSnapshot`, it has no write path anywhere in this codebase — no scheduled job, no route, no other service populates it, even though a real UI (`homework_system.get_current_champions`) reads from it and displays a "This Week's Champions" panel. See §5.6 for this alongside the codebase's other honestly-flagged gap.

### 5.5 AI conversations

```mermaid
erDiagram
    User ||--o{ AIConversation : has
    Post ||--o{ AIConversation : "related_post_id (nullable)"
    Comment ||--o{ AIConversation : "related_comment_id (nullable)"
    User ||--o| AIUsageQuota : has

    AIConversation {
        int user_id FK
        json messages "conversation history, JSON blob"
        bool is_archived
        int total_messages
        text last_incomplete_message "resume-on-continue"
        datetime last_message_at
    }
```

A composite index on `(user_id, is_archived, last_message_at)` covers the hottest query in this table — the conversation sidebar's "my active conversations, most recent first" load — and, via the leftmost-prefix rule, also serves plain `user_id`-only lookups without needing a second index. `last_incomplete_message` exists because a token-limit-truncated AI response used to rely entirely on the model inferring "continue where you left off" from conversation history; it's now written explicitly and read back as a system instruction when the user hits "continue," so the model is told exactly what it already said rather than guessing.

### 5.6 Two honest gaps: tables that exist but aren't load-bearing

Two models in this schema have a real definition and, in one case, a real UI built around them, but no working data pipeline behind them — worth naming both together, since they're the same class of finding and the pattern matters more than either instance on its own: a table's presence in `models.py` is not the same claim as a table being load-bearing, and this codebase is not free of that gap.

# Schema reserved for planned full-text search — not currently populated.
**`SearchIndex`** is defined with a docstring stating it's meant for full-text search. It is never populated and never queried anywhere in the codebase — every search endpoint in `search_service.py` runs unindexed `ILIKE '%term%'` against the live `users`/`posts`/`threads` tables instead. The table hasn't been dropped because doing so is a destructive schema change that needs a real migration and a product decision on whether full-text search is still planned.

**`WeeklyChampion`** is the more interesting of the two, because the read side is genuinely built: `homework_system.get_current_champions()` queries it (and `leaderboard_service` reads it to flag a user's champion status), and the homework dashboard renders a real "This Week's Champions" panel from whatever rows it finds. But no code anywhere in this codebase — not a scheduled job, not a route, not another service — ever inserts a row into it. It isn't one of the five scheduled jobs documented in `BACKGROUND_JOBS.md` §2.2, despite being exactly the shape of work that belongs there alongside the leaderboard snapshot jobs. The feature is UI-complete and schema-complete; the computation step that would make it live is the missing piece.

Both are flagged here rather than presented as working infrastructure, in keeping with this document's own standard: the goal is to make the real engineering legible, which means being equally direct about what isn't finished yet.

---

## 6. Authentication & authorization architecture

### 6.0 Account lifecycle

```mermaid
stateDiagram-v2
    [*] --> pending_verification: POST /register (email link) — pin = PENDING_VERIFICATION
    [*] --> pending_onboarding: Google callback (new user, email already verified)
    pending_verification --> pending_verification: verify-email (email_verified = true, session issued)
    pending_onboarding --> pending_verification: POST /onboard (optional step)
    pending_onboarding --> approved: POST /complete-registration (onboarding is optional)
    pending_verification --> approved: POST /complete-registration (username + password)
    pending_verification --> [*]: purged after 7 days if the email was never verified
    approved --> approved: POST /onboard (preferences only — status never changes)
```

Only `approved` accounts reach product routes. `role_required` rejects every other status with
403 `registration_incomplete`; the few routes a registering user needs (`/auth/me`, `/users/me`,
the onboarding suggestions/connect routes) use `token_required_allow_pending`, which accepts the two
pending states for verified emails. A registration that is abandoned half-way is recoverable: signing
up again (or `POST /resend-verification`) sends a fresh link, and "forgot password" followed by a
login sends a verified user on to `/complete-registration`. See `SECURITY.md` §1.5–§1.8.

### 6.1 Sessions and tokens

![Refresh token rotation and reuse detection — DB-backed, hashed at rest, rotated on every use, with a multi-tab grace window](assets/architecture/refresh-token-rotation.png)

```mermaid
sequenceDiagram
    participant C as Client
    participant R as Route (role_required)
    participant DB as Postgres
    participant Redis as Redis

    Note over C,R: Login
    C->>R: POST /auth/login (email + password)
    R->>DB: Verify password hash
    R->>DB: auth_service.record_login_and_commit() — streak, activity row
    R->>DB: auth_service.issue_refresh_token() — new family_id, hashed
    R->>C: Set-Cookie: access_token (30min JWT), refresh_token (7d, httponly)

    Note over C,R: Authenticated request
    C->>R: Request + access_token cookie
    R->>R: decode_token() — verify signature + expiry
    R->>DB: User.query.get(payload.user_id)
    R->>R: check user.role in allowed_roles
    R->>R: check user.status == approved (or pending + verified email on opt-in routes)
    R->>R: g.current_user_id = user.id

    Note over C,R: Token refresh (access token expired)
    C->>R: POST /auth/refresh-token (refresh_token cookie)
    R->>DB: auth_service.rotate_refresh_token()
    alt token unused, valid
        DB->>DB: check account is eligible, then compare-and-set: UPDATE ... SET revoked WHERE revoked = false,<br/>issue new row (same family_id)
        R->>C: new access_token + new refresh_token cookies
    else token already revoked, within 10s grace
        Note over DB: legitimate multi-tab race — hand back access token,<br/>do NOT re-rotate or overwrite the cookie
        R->>C: new access_token only
    else token already revoked, outside grace window
        Note over DB: replay signal — revoke entire family
        DB->>DB: UPDATE refresh_tokens SET revoked=true WHERE family_id=...
        R->>C: 401 — re-authenticate required
    end
```

**Access tokens** are short-lived (30 minute) stateless JWTs — unchanged in this refactor, since their short lifetime already bounds the exposure window without needing revocation machinery. **Refresh tokens** are the opposite: 7-day-lived bearer credentials, which is exactly the profile where a stateless, unrevocable JWT is the wrong tool. The refresh token is opaque on the wire; only its SHA-256 hash is ever persisted (`RefreshToken.token_hash`), so a database leak doesn't hand out usable long-lived credentials the way storing the raw value would.

**One-time email tokens.** Password-reset (1 hour) and email-verification (5 hours) tokens are opaque, stored only as SHA-256 hashes and spent with a single conditional `UPDATE ... WHERE used = false AND expires_at > now`, so concurrent requests cannot both succeed. The consume step does not commit; the caller changes the password / verifies the email and commits once, so a failure leaves the link unspent. A password reset also revokes every refresh token of the user. Emailed links are built from `PUBLIC_BASE_URL` rather than request headers. A scheduled job purges abandoned sign-ups and long-expired tokens (`BACKGROUND_JOBS.md`).

**Onboarding connections.** `/connections/onboarding/*` is authenticated; connecting sends an ordinary pending request, never overwrites an existing connection row, and suggestions come from an SQL-bounded candidate pool (`services/onboarding_service.py`).

**Rotation-on-use with reuse detection.** Every `/refresh-token` call marks the presented token `revoked` and issues a new one in the same `family_id`. If a token that's already `revoked` is presented again, that's either (a) a genuine replay of a stolen token, or (b) two browser tabs racing — Tab A refreshes and rotates first, Tab B (holding the same cookie) presents the now-superseded token moments later. A **10-second grace window** on a revoked token's immediate successor distinguishes the two: within the window, the caller gets a working access token without a new refresh-token rotation (Tab B simply continues using the token Tab A already installed); outside the window, or for anything more than one generation removed, the entire token family is revoked immediately, forcing every session descended from that login to re-authenticate. This is standard refresh-token-rotation reuse detection, with the grace window added specifically because a strict "any reuse kills the family" rule breaks the ordinary multi-tab case, which is common enough to matter.

**Cookies, not headers.** The frontend authenticates via three cookies (`access_token`, `refresh_token`, `csrf_token`) rather than an `Authorization` header — which is why `supports_credentials=True` on the Flask-CORS configuration is load-bearing, not optional: browsers refuse to combine `Access-Control-Allow-Credentials: true` with a wildcard origin, so `CORS_ALLOWED_ORIGINS` must be the real frontend origin(s) in any environment with a cross-origin frontend, or the browser rejects the request before the app's own logic ever runs. `ACCESS_TOKEN_HTTPONLY` (config flag, **default `true`**) governs whether `access_token` itself is `httponly` — when it is, a separate JS-readable `csrf_token` cookie is issued alongside it, intended as a double-submit CSRF pattern. Being a config flag rather than a code branch removed after rollout means the switch is instant and reversible without a redeploy. `student_bp.before_request` (`enforce_csrf`) validates the `csrf_token` cookie against the `X-CSRF-Token` header on every mutating request; only a short list of pre-auth routes is exempt, and the registration-step routes are exempt only when no `access_token` cookie is present — see `SECURITY.md` §2.1 and §7.

---

## 7. Reputation system — one write path

```mermaid
flowchart LR
    subgraph Callers["Callers (the only three that award today)"]
        A["Post reaches 10/50/100 likes<br/>(once per post)"]
        B["Comment marked solution<br/>(reversed on unmark/switch)"]
        C["Comment marked helpful<br/>(once per marker per comment)"]
    end
    A & B & C --> AWARD["award_reputation()<br/>services/reputation_service.py"]
    AWARD --> LOCK["Lock user row (FOR UPDATE)"]
    AWARD --> IDEM["idempotency_key -> UNIQUE index<br/>repeat = no-op"]
    AWARD --> FLOOR[Floor reputation at 0]
    AWARD --> TIER["get_reputation_level()<br/>ONE shared lookup table"]
    AWARD --> HIST["Write ReputationHistory row<br/>applied delta + before/after"]
    AWARD -.->|after commit| INVAL["Bump per-user cache version +<br/>invalidate rep/analytics/badge-progress keys"]
    TIER --> LEVELUP{Level changed?}
    LEVELUP -->|yes| NOTIFY["notify_level_up +<br/>schedule badge check (job)"]
    LEVELUP -->|no| DONE[Return, caller commits]
```

`award_reputation()` is the only function in the codebase that mutates `User.reputation`. It floors the result at zero, recomputes the user's tier from a single shared lookup table (`services/reputation_levels.py`), and writes an auditable `ReputationHistory` row with the before/after values and the applied delta — all in the same call, so a reputation change and its audit trail can never exist independently of each other.

The reputation-tier lookup used to exist in up to four separate places across the codebase — and they disagreed at boundary values. `User.update_reputation_level()`'s own docstring documents the specific bug this caused: one implementation used strict `<` comparisons for tier boundaries while the shared table used an inclusive min/max range, and the two disagreed at exactly `reputation == 1000`. Consolidating to one table, read by every module that needs it (badges, leaderboard, the reputation service itself), removes the class of bug entirely rather than fixing the one instance that happened to be caught.

The screenshot below shows the ledger in the actual profile UI — the +189 / -0 / 189 totals are not read from a stored field, they're computed live by summing `ReputationHistory` rows, which is what makes the running total independently auditable:

![Annotated reputation history screenshot showing the immutable ledger the displayed totals are computed from](assets/architecture/annotated-reputation-ledger.png)

**Cache invalidation is deliberately partial, not total.** After a reputation change commits, the acting user's own caches are retired: `award_reputation()` only *schedules* the invalidation and it runs from a session `after_commit` hook (discarded on rollback), because invalidating before the commit lets a concurrent reader re-cache the old value for a full TTL. Per-user leaderboard caches (rank, nearby, standing, connections, breakdown) embed a version counter (`sh:1:ver:{user_id}`, see `cache_service.cached(version_key=...)`), so retiring all of them is a single `INCR` rather than a keyspace `SCAN`. It does **not** invalidate the shared global leaderboard page cache, even though one user's reputation change can in principle shift every other user's rank. Fan-out invalidation on every reputation write across the platform would defeat the cache; the 60-second TTL is the accepted trade-off (§13), and the shared pages use single-flight so an expiry costs one recomputation, not one per concurrent request.

**Taking an award back.** `reverse_reputation()` appends a compensating (negative) ledger row for the newest not-yet-reversed award of an action/object pair (unique key `rev:<award id>`), so history stays append-only. Unmarking or switching a solution uses it; the solution reward's idempotency key carries the marking time, so a replayed request cannot pay twice while a genuine re-mark after an unmark pays again.

**Badges.** Badge definitions (`BADGE_DEFINITIONS`) are data, seeded idempotently on startup and by `flask seed-badges` (opt out of the startup run with `SEED_BADGES_ON_STARTUP=false`). Badges are evaluated by `check_badges_job` on a dedicated RQ queue (`sh:1:rq:badges`); `services/badge_triggers.schedule_badge_check()` enqueues it after the transaction commits for the events that change badge inputs — post created, login, connection made, thread created/joined, helpful mark, reputation level change. `POST /badges/check-all` remains a manual fallback. Awards are race-safe (the insert runs in a SAVEPOINT against `UNIQUE(user_id, badge_id)`, `Badge.awarded_count` is an atomic increment), services never commit, badges are permanent (never revoked when numbers later fall), and "Early Adopter" is measured against `PLATFORM_LAUNCH_DATE` when set (otherwise the earliest `joined_at`). "Reputation Master" requires 1001, the start of the Master tier.

---

## 8. Social & content architecture

Posts, comments, reactions, bookmarks, and mentions follow a conventional shape, with two things worth calling out: **denormalized counters with a reconciliation safety net**, and **priority scoring computed on read, never persisted as a read side effect**.

Bookmarks have their own service (`services/bookmark_service.py`): every write path goes through it, counters (`Post.bookmark_count`, `BookmarkFolder.bookmark_count`) change via atomic clamped `UPDATE`s, and the paginated list reuses `services/post_hydration_service.py`, the same batched loading the feed uses, so query count doesn't grow with page size or bookmark count.

Post-level counters (`comments_count`, `bookmark_count`, `views_count`, `positive_reactions_count`) are maintained incrementally at write time rather than computed with a `COUNT(*)` on every read. A weekly scheduled job (§12, `reconcile_denormalized_counts()`) recomputes the true count from the underlying rows and compares it against the stored value. What happens on a mismatch depends on what the counter is used for, not just where it lives:

- **Display-only counters** (post comment/bookmark/view/reaction counts, `Thread.message_count`) are auto-corrected — a wrong number here is purely cosmetic.
- **`Thread.member_count`** is treated differently, because it gates a real business rule (`max_members` capacity checks) elsewhere in the codebase. It's **alert-only** — logged as a drift, never silently overwritten — because auto-correcting it risks masking a genuine upstream bug that's actively over-admitting members past capacity. Silently "fixing" the number would hide the actual problem.

Homework assignment priority (`homework_service.calculate_priority_score`) is a pure function of `due_date`, `difficulty`, `status`, and `estimated_hours` — it takes no database session and mutates nothing. It used to be computed and written into `assignment.priority_score` as a side effect of *reading* the assignment list, which meant simply viewing your homework feed could trigger a database write. It's now computed fresh on every read for read-only endpoints, and only explicitly persisted at the three genuine mutation points (create, update, quick-action) that decide to store it.

---

## 9. Messaging & connections gating

A student cannot DM a stranger cold. `connection_service.can_message(sender_id, receiver_id)` requires a mutual-accept `Connection` row with `status == "accepted"` before a direct message can be sent — this is enforced in the service layer the messaging routes call, not only in the UI, so it holds regardless of which client hits the API. Thread membership is explicitly insufficient on its own: being in the same group thread as someone does not grant DM access; connecting does.

High-compatibility connection requests (`compatibility_score >= 70`, computed by `connection_service.calculate_compatibility_score` from shared subjects, complementary skills, schedule overlap, and department match) auto-accept on send — the `send_connection_request` route in `crud.py` creates the `Connection` row directly with `status="accepted"` rather than `"pending"` when the score clears the threshold, and notifies both users of the instant connection. Lower-scoring requests go through the ordinary request → accept flow.

---

## 10. Notification architecture

```mermaid
flowchart TB
    CALLER["~35 call sites across the codebase<br/>(mentions, badges, connections, threads, homework...)"]
    NOTIFY["notification_service.notify()<br/>single funnel point"]
    CALLER --> NOTIFY
    NOTIFY --> RULES{"Recipient setting off?<br/>Recipient blocked the actor?<br/>Repeat of a deduped event?"}
    RULES -->|yes| NONE["Nothing created, returns None"]
    RULES -->|no| ROW["Notification row inserted<br/>Postgres, source of truth"]
    ROW --> COMMIT{"Caller's transaction<br/>commits?"}
    COMMIT -->|rolls back| DROP["Queued pushes dropped"]
    COMMIT -->|commits| WS["WebSocket event to the user's room<br/>(best-effort, Redis message queue)"]
    COMMIT -->|commits| JOB["Push job on the push queue<br/>(only if Firebase is configured)"]
    JOB --> WORKER["Worker: FCM push, prune dead tokens"]
    ROW --> COUNT["Unread count = indexed COUNT(*)<br/>GET /profile/notifications/unread-count"]
```

`notification_service.notify()` is the one funnel every notification-producing call site goes through, which keeps the rules below consistent instead of reimplemented per call site. It does not commit: the caller's transaction owns that, like every other service function.

**Before anything is written**, `notify()` returns `None` and creates nothing when:

- the recipient turned notifications off (`notification_settings["enable_notification"] is False`). The setting is enforced at *creation*, so opted-out users cost no rows, pushes or counters, and existing history stays visible;
- the recipient has **blocked the actor** (`actor_id`, passed by every producer that has a human actor). Blocking used to stop only connection requests;
- `dedupe=True` and the same actor already caused a notification of that type about that object for this recipient (comment likes use this, so like/unlike/like does not re-notify).

**Then**, in the caller's transaction:

1. **A `Notification` row is inserted** — the durable source of truth, with the `actor_id` and a `link`. Links are validated as same-origin app paths and, when a producer passes none, derived from `related_type`/`related_id` (post, comment → its post, thread, user profile, help request, the app home for homework).
2. **A live push is queued on the session**, not sent. After the outermost transaction **commits**, the WebSocket event is emitted and, if Firebase is configured, one push job is enqueued on the push queue. If the transaction rolls back the queued pushes are dropped; each push remembers the (sub)transaction it was created in, so rolling back a `SAVEPOINT` drops only its own. Previously the push went out before the commit, so a rolled-back request left clients holding a card for a row that never existed.
3. **Failures never propagate.** A failed WebSocket emit or push enqueue is logged; the row already exists and shows up on the next fetch. Clients also refetch on every Socket.IO (re)connect, so events missed during an outage are recovered from the database.

**There is no Redis unread counter.** The unread count is an indexed `COUNT(*)` over `ix_notifications_user_read_created (user_id, is_read, created_at)`, so it cannot drift from the rows. An earlier Redis counter was removed: nothing read it, a missing key made `INCR`/`DECR` create a wrong value that readers would have trusted, every write refreshed its TTL so drift never healed for an active user, and it was bumped before the transaction committed. Badges use the count-only `GET /profile/notifications/unread-count`; `GET /profile/notifications/all` is a cursor-paginated list (`limit`, `before_id`, `has_more`, `next_cursor`).

**Types and filters** are declared once in `services/notification_types.py` (chip → types, links that don't apply); the route filter, the frontend chip list and the producers are checked against it by tests.

**Retention.** `purge_old_notifications_job` runs daily (distributed lock, maintenance queue, bounded batches): read notifications are deleted after 60 days, unread after 365, and no user keeps more than their newest 1,000.

**Push** is delivered by the worker, not in a request: `services/jobs/push_jobs.py` reads the user's current FCM token, sends a data-only message (so the service worker opens the notification's own link), removes a dead token, and raises on a transient failure so RQ retries. It is off unless the `FIREBASE_*` variables and credentials are set (`services/push_config.py`, `services/push_notifications.py`), and the settings toggle is not rendered when it is off.

---

## 11. AI architecture

This is the most substantial subsystem in the codebase, so it gets the most space. The short version: **one classified call engine, five distinct entry points that all funnel into it, and — as of the llm-gateway migration — exactly one upstream: a self-built, self-hostable [llm-gateway](https://github.com/Devpaul-01/llm-gateway) instance that owns the provider/key/model failover this codebase used to do itself.**

That migration moved the hard, infrastructure-shaped part of this subsystem — per-key cooldowns, a provider blacklist, background model discovery, six vendor SDKs — out of StudyHub's own request path and into its own repository. This codebase's job shrank to: build an OpenAI-shaped request (with a ranked `fallback_models` chain attached), send it to the gateway's `POST /v1/chat/completions`, and classify the one HTTP response that comes back. §11.1–11.2 below describe what's still here; §11.3 describes what moved.

### 11.1 Entry points

```mermaid
flowchart TB
    E1["Group-chat @mention<br/>(5 personas, thread-scoped)"]
    E2["Meeting-notes generator<br/>(summarize last 10-500 messages)"]
    E3["Per-message AI actions<br/>(summarize/translate/explain/to_code/fact_check)"]
    E4["Standalone Learnora chat<br/>(SSE streaming)"]
    E5["Post-context Q&A<br/>(ask about a specific post)"]

    E1 & E2 & E3 & E5 --> QUEUE["_build_call_queue()<br/>at most ONE entry now — primary model +<br/>fallback_models chain, gateway walks it server-side"]
    QUEUE --> CALL["call_ai_response()<br/>one gateway call per attempt"]
    CALL -->|success| CLEAN["clean_ai_response()<br/>strip reasoning blocks, unwrap stray code fences"]
    CALL -->|failure| CLASSIFY["classify_provider_error()<br/>splits into 4 outcomes, against the gateway's error surface"]

    CLASSIFY --> KF["KEY_FAULT — unused against the gateway<br/>(single key; 401/403 is NON_RETRYABLE instead)"]
    CLASSIFY --> PT["PROVIDER_TRANSIENT (429/502/503/504 from gateway)<br/>short client-side cooldown, do NOT rotate — only one key"]
    CLASSIFY --> BM["BAD_MODEL (400 + bad-model signal)<br/>evict model from this process's fallback_models list"]
    CLASSIFY --> NR["NON_RETRYABLE<br/>abort immediately — same single gateway would fail identically"]

    E4 -->|"needs token-by-token streaming"| STREAM["StudyAssistant.stream_response()<br/>separate SSE path, same classification"]

    CALL -.->|"one HTTPS call, one project key"| GW["llm-gateway<br/>(github.com/Devpaul-01/llm-gateway)<br/>owns failover across 12 registered providers"]
```

Five distinct product surfaces — a thread `@mention`, the meeting-notes generator, the per-message AI action menu, the standalone Learnora chat, and post Q&A — used to each hand-roll their own retry loop, with retry counts and timeouts that had quietly drifted apart from each other across the four non-streaming call sites. They funnel into one consolidated engine, which now makes exactly one outbound call per attempt rather than walking a long provider×model queue itself.

![AI call routing, classification, and failover — entry points, call queue, and the four-way error classification, now resolved against a single self-hosted gateway](assets/architecture/ai-provider-routing.png)

### 11.2 Failure classification: re-derived against the gateway's own error surface

The core design decision is unchanged from before the migration: **not every failure means the same thing, and treating them identically wastes a resource that costs real money and has a real recovery time.** `classify_provider_error()` still looks at real structured failure data — an HTTP status code, the gateway's own parsed JSON error body, a network-level exception type — never a re-parsed message string, and still sorts every failure into exactly one of four categories. What changed is which statuses map to which category, because the classification now runs against **llm-gateway's own error surface** (`internal/httpserver/apierror.go` + `internal/providers/errors.go` in that repo), not each vendor's raw API:

| Category | Trigger | Action |
|---|---|---|
| `KEY_FAULT` | *(no longer used against the gateway)* | With only one gateway key left, "cool this key and rotate to another" has no working alternative to rotate to — a 401/403 (invalid/revoked gateway key) is now a hard misconfiguration, filed under `NON_RETRYABLE` instead |
| `PROVIDER_TRANSIENT` | 429 / 500 / 502 / 503 / 504 from the gateway — its own admission control (rate limit / concurrency / daily token budget) and upstream failures once **every** provider/credential it has is exhausted | Short client-side cooldown (`LLM_GATEWAY_COOLDOWN_SECONDS`, default 20s) before the next call — protecting a struggling gateway, not picking a different key |
| `BAD_MODEL` | 400 + a structured model-not-found signal | Evicted from this process's in-memory `fallback_models` list (`evict_model`), so the same dead model name isn't retried every request until the next deploy |
| `NON_RETRYABLE` | 400 (malformed request) / 401 / 403 (gateway key missing, invalid, or revoked) / 413 (body too large) | Stop immediately — retrying the identical request against the same single gateway would fail the same way every time |

The distinction that matters most in practice is still `PROVIDER_TRANSIENT` vs. `NON_RETRYABLE`: a gateway-reported rate limit or a transient 503 from *every* provider it has is worth a short retry once the gateway recovers, while a dead or revoked gateway key will never succeed no matter how many times the identical request is retried.

The `BAD_MODEL` detection (`_is_bad_model_signal`) is itself narrow by design — it checks the gateway's structured `error.type` / `error.code` / `error.message` fields for a model-related pattern, not an arbitrary substring match against the full response body, which keeps it from misfiring on unrelated 400s that happen to mention the word "model" somewhere in an unrelated context.

### 11.3 What moved into llm-gateway, and what's left here

Before the migration, this module *was* the failover engine: per-key cooldowns, provider-type blacklisting, a round-robin rotation index, and a background model-discovery thread all lived in `MultiProviderManager`, Redis-shared across instances behind the `AI_PROVIDER_REDIS_STATE_ENABLED` kill switch. All of that bookkeeping across real provider credentials now lives inside [llm-gateway](https://github.com/Devpaul-01/llm-gateway) itself — a separate, self-hostable service StudyHub talks to as a client, not a library this codebase owns:

- **Provider/key rotation and circuit breaking** — across whichever real providers are configured on the gateway project (its registry supports groq, mistral, openrouter, gemini, openai, deepseek, together, fireworks, cerebras, xai, deepinfra, sambanova; the pre-migration list also included Cohere and Cloudflare Workers AI, which aren't in that registry and currently have no equivalent).
- **Credential storage** — StudyHub holds exactly one secret for this subsystem now, `LLM_GATEWAY_API_KEY`, a project-scoped gateway key. The real per-provider vendor keys live only on the gateway side.
- **Model discovery/validity** — the gateway resolves a model by bare name, an explicit `provider` field, or an unambiguous `provider:model` form; this codebase's `GATEWAY_TEXT_MODELS` / `GATEWAY_VISION_MODELS` catalog is written in the explicit `provider:model` form specifically so routing never depends on the gateway's own model→provider inference table staying in sync with it.

What's left in **this** codebase, by design, is now much smaller:

- A short **client-side cooldown** (`MultiProviderManager`, class name kept for backward compatibility with existing imports/tests) that stops this process from hammering a gateway that's currently struggling — still Redis-backed and cross-instance via the same `AI_PROVIDER_REDIS_STATE_ENABLED` kill switch as before, just over one shared cooldown key instead of one key per vendor credential. Every Redis read/write here is still fail-open: a Redis hiccup degrades to an occasional redundant retry, never a raised exception that breaks an AI call.
- Building the **`fallback_models` chain** attached to every request (`_fallback_models_for`) — so the gateway walks its whole chain server-side, across every provider/credential it has, in one HTTP call, before ever reporting a failure back to StudyHub. `_build_call_queue()` therefore returns **at most one** local queue entry; a second local attempt after that one fails would just be re-asking the same gateway to retry a chain it already exhausted.
- `warm_model_discovery()` — kept as a call site and method name so `app.py`'s `create_app()` needs no changes, but against a gateway there's no per-provider `/v1/models` crawl left to do. It's now a cheap, synchronous, best-effort log of the resolved configuration (no background thread, no network call).

### 11.4 Response reliability

Every AI response is sanitized (`clean_ai_response`) before it's stored or shown: stripping leading `<think>`/`<reasoning>` blocks some reasoning models emit, removing stray SSE protocol artifacts, and unwrapping a response a model mistakenly wrapped entirely in a bare code fence — with a heuristic specifically designed to avoid unwrapping *genuine* fenced code the model intended to show, while leaving real markdown formatting untouched since the frontend renderer depends on it surviving.

Vision handling is still model-aware, not one-size-fits-all: image attachments are base64-encoded and sent as `image_url` parts only when the currently-selected model actually supports vision; otherwise the image is replaced with an explicit text placeholder describing that an image was attached but can't be shown, rather than being silently dropped or causing the request to fail. The specific per-vendor multimodal-payload quirks this used to work around (providers that reject the array-of-parts message format outright with no image present) are now the gateway's problem to normalize, since it — not this codebase — is the thing actually dialing each vendor's API.

Conversation history longer than 10 messages is automatically summarized before being sent through the gateway — older turns condensed into a short digest, the 5 most recent messages kept verbatim — so prompt size stays bounded without losing all prior context.

### 11.5 Streaming with mid-stream recovery

```mermaid
sequenceDiagram
    participant C as Client (SSE)
    participant SA as StudyAssistant.stream_response()
    participant GW as llm-gateway
    participant P as Real provider(s), server-side

    C->>SA: Chat request
    SA->>GW: Open stream (model + fallback_models)
    GW->>P: Dial primary model
    P-->>GW: token, token, token...
    GW-->>C: token, token, token... (relayed)
    P--xGW: Mid-stream failure
    Note over GW: Gateway's own failover —<br/>tries next model in fallback_models
    GW->>C: {"type": "provider_switch"}
    GW->>P: Open stream on next model
    P-->>C: token, token, token... [DONE]
```

AI chat and connection overviews are all delivered as Server-Sent Event streams, not blocking JSON responses. If a provider fails partway through an already-open stream, failover now happens on **the gateway's side of the wire** — StudyHub still relays a `provider_switch` event to the client rather than failing the whole request outright, so the user still never has to notice the failure or resubmit, but the actual model-switching logic is the gateway's, not this codebase's. Header-stage failures StudyHub's own client sees before any tokens arrive (a non-2xx status from the gateway itself, a timeout talking to it) are still classified through the four-category taxonomy in §11.2.

### 11.6 Graceful degradation, not just failover

One AI feature — the personalized "why should we connect" overview shown between two users — has a fully-functional, template-based fallback built from the *exact same* compatibility-scoring data the AI prompt itself would have used. If the gateway is unreachable, the feature still returns a coherent, auditable answer instead of an error screen. This is a deliberate pattern in the codebase rather than a one-off: build the deterministic version first, let AI enhance it when available, and never let the AI layer become a single point of failure for a feature that has a reasonable non-AI answer.

### 11.7 What's still process-local, and why

Not everything moved to Redis in the horizontal-scaling pass, and one of the two things left as-is is a genuinely deferred migration, not a "no correctness gap here" case like the other:

- **Typing-indicator dedup bookkeeping** (`TypingStatusManager`) stays local by design. It only suppresses a redundant re-emit of an event the client already has — the actual broadcast already reaches every instance once `message_queue` is wired into Flask-SocketIO's Redis pub/sub, so there's no cross-instance correctness gap to close here.
- **`_auto_reply_buckets`** — the sliding-window limiter gating Learnora's auto-reply-without-`@mention` behavior (§9.2 in `PRODUCT_OVERVIEW.md`) — is explicitly named in the module's own migration notes as the one item that's genuinely still deferred, not a deliberate "doesn't need it" case. It's a real, working, process-local rate limiter; under multiple instances, a user's cap on triggering unprompted auto-replies resets whenever their socket connection happens to land on a different instance, the same class of gap the thread-message and AI-action limiters closed. It wasn't folded into that same fix because it needed its own migration rather than being dead code that could be replaced outright — see the next point.

Worth being precise about the AI-action rate limiter specifically, since it's easy to describe imprecisely: `_ai_action_buckets` (gating the per-message Explain/Summarize/Translate/To Code/Fact Check actions) wasn't a working in-memory limiter that got upgraded to Redis. Per the module's own audit notes, it was **declared but never actually read or written anywhere** — meaning thread-level AI actions had no rate limit at all before this fix. The Redis-backed `RedisFixedWindowLimiter` that now backs it replaced dead code, not a functioning single-process mechanism.

AI provider failover state (§11.3) is the one of these that's fully migrated and Redis-backed; the equivalent decision for typing indicators was made deliberately, not by omission, because the two have genuinely different correctness requirements. `_auto_reply_buckets` sits between the two — real and working, but explicitly acknowledged in the code as unfinished business.

---

## 12. Background processing

Covered in full detail in [`BACKGROUND_JOBS.md`](BACKGROUND_JOBS.md). In summary: five APScheduler cron jobs, each wrapped in a Redis distributed lock so exactly one instance executes on any given tick regardless of how many scheduler-enabled processes are running; two of those jobs enqueue work onto RQ queues rather than running inline, while the other three (which already have their own idempotency guards and bounded runtime) execute directly inside the locked tick.

---

## 13. Redis architecture — four distinct roles

Redis is used for four structurally different purposes in this codebase, each with a different failure posture. Conflating them under a single "caching layer" label would understate what's actually happening.

| Role | Module | Failure posture | Why |
|---|---|---|---|
| **Response/query cache** | `cache_service.py` | **Fail-open** | A cache miss just means recomputing — never worth breaking a request over |
| **Distributed lock** | `distributed_lock.py` | **Fail-closed** (deliberate exception) | Duplicate scheduler execution is a real correctness bug; skipping a tick is cheap |
| **Presence / pub-sub** | `presence_service.py`, Flask-SocketIO `message_queue` | **Fail-open** | Presence being briefly wrong is cosmetic, not a security or correctness issue |
| **Durable job queue** | `job_queue.py` (RQ) | N/A — Redis is the queue's actual storage | If Redis is down, jobs simply can't be enqueued or processed; there's no fallback because there's nothing to fall back to |

**Cache** (`cache_service.py`) wraps every Redis call in its own `try/except`; a `get()` failure is treated identically to a cache miss, and a `set()`/`delete()` failure is silently dropped. No caller needs its own error handling — the fail-open boundary is entirely inside this one module. Pattern-based invalidation (`delete_pattern`) uses `SCAN`, not `KEYS`, specifically because `KEYS` is O(N) over the entire keyspace and blocks Redis's single event loop for the duration; `SCAN` is cursor-based and non-blocking.

**Distributed locking** (`distributed_lock.py`) is the one deliberate exception to the fail-open default everywhere else in the app. If Redis is unreachable when a scheduler tick fires, `acquire()` returns "not acquired" and the caller is expected to skip the protected operation entirely for that cycle — never run it unprotected. This is fail-**closed** on purpose: this lock exists specifically to prevent duplicate execution where duplicate execution is the actual danger (two instances both writing a duplicate leaderboard snapshot for the same period), and failing open here would silently defeat the reason the lock exists at all. The lock itself uses an atomic `SET key value NX EX ttl` for acquisition (single round trip, no separate exists-then-set race) and a Lua script for compare-and-delete release — a lock is only ever deleted by the exact `owner_token` that acquired it, generated fresh per acquisition attempt (`host:pid:uuid4`), so a lock whose TTL already expired and was re-acquired by a different instance can never be deleted out from under that new owner by the original, now-late caller's `release()`.

**Presence** (`presence_service.py`) tracks per-socket liveness with TTL'd keys and an untimed per-user index set, cross-checked against each other on every read rather than trusted as one flat structure — see §14 for why. **Rate limiting** on WebSocket thread-message sends and thread-level AI actions is Redis-backed (`RedisFixedWindowLimiter`, `websocket_rate_limiter.py`) for the same reason presence is: a per-user cap enforced against in-memory state resets every time that user's socket happens to reconnect to a different instance, which defeats the point of the cap under more than one process. HTTP-layer rate limiting (`rate_limit_service.py`) uses Flask-Limiter with Redis storage in production, falling back to `memory://` in dev/test, and is configured to fail open on a storage error (`RATELIMIT_SWALLOW_ERRORS=True`, a short 1-second connect timeout so a down Redis fails fast rather than hanging the request).

![Shared cached page plus per-viewer live overlay — the pattern behind the leaderboard, badges, and top-earners rankings](assets/architecture/cache-split-pattern.png)

The screenshot below shows this pattern in the actual leaderboard UI — the ranked list and point totals come from the 60-second shared cache; the "Your rank" card, connection status on each row, and highlighted "you are here" position are computed per request and never touch that cache:

![Annotated leaderboard screenshot showing the shared-cache boundary against the always-live per-viewer overlay](assets/architecture/annotated-leaderboard-cache.png)

---

## 14. WebSocket presence — multi-device aware

```mermaid
flowchart TB
    CONNECT["User connects socket"] --> SOCK["sh:1:ws:sock:{sid} key set<br/>TTL'd — 'is THIS socket alive'"]
    CONNECT --> INDEX["sh:1:ws:user:{user_id} — untimed index<br/>Set of every sid this user has ever registered"]

    QUERY["'Is user online?' query"] --> CHECK["Check every sid in the index set<br/>against its own sock: key"]
    CHECK --> HEAL["Any sid with no live sock: key<br/>is pruned from the index on this same read"]
    HEAL --> RESULT["Online iff ANY sid still has a live sock: key"]

    style HEAL fill:#e8f5e9
```

Redis has no per-member TTL within a Set — only a whole-key TTL. A user can have multiple simultaneous sockets (several open tabs, or a phone and a laptop at once), so presence can't be a single TTL'd key per user without one device's disconnect incorrectly flipping the user offline while their other devices are still live. The split above — a TTL'd key per socket, cross-checked against an untimed per-user index set — means "is user X online" is answered by checking whether *any* of their indexed sockets still has a live `sock:` key, and the index self-heals (stale entries are removed) on the same read that answers the query, with no separate sweep job required for correctness. A background sweep does exist (each WebSocket manager touches its own locally-held sockets' TTLs roughly every 45 seconds) but it exists to keep live sockets alive, not to clean up dead ones — the read-time pruning handles that.

This same module also tracks which thread a user is *actively viewing* right now (`set_active_thread`/`get_active_thread`), which is what lets a newly-sent thread message get the correct initial delivery status — `read` if the recipient has that thread open right now, `delivered` if they're online but elsewhere, `sent` otherwise — computed from real cross-instance presence data rather than a guess.

![WebSocket presence — per-socket TTL keys cross-checked against a per-user index set, self-healing on read, multi-device aware](assets/architecture/websocket-presence.png)

---

**Legacy manager.** `services/websocket_events.py` (about 1,500 lines) is an earlier combined manager that defines an overlapping set of handlers. The app never imports it: `app.py` initialises only `init_message_websocket`, which wires up the message and thread managers. It is retained for reference, and earlier docs that pointed to it as the source of truth were wrong — the real event inventory is in `API_REFERENCE.md`'s WebSocket Events section.

### 14.1 Direct messages — how the pieces fit

```mermaid
sequenceDiagram
    participant UI as Client (static/js/message)
    participant WS as websocket_messages.py
    participant SVC as direct_message_service.py
    participant DB as Postgres
    participant RD as Redis

    UI->>WS: send_message {receiver_id, body, client_temp_id, resources}
    WS->>RD: per-user rate limit (shared across instances)
    WS->>WS: validate (message_validation) + accepted Connection
    WS->>SVC: resolve_uploads(sender, resources)
    SVC->>DB: message_uploads rows owned by the sender
    WS->>DB: INSERT messages (unique sender_id+client_temp_id)
    WS-->>UI: message_sent to every session of the sender
    WS-->>UI: new_message to the receiver's sessions
    UI->>WS: mark_read {ids}  (only while the tab is visible)
    WS->>SVC: mark_messages_read(receiver-only)
    WS-->>UI: messages_read to each real sender
```

* **One implementation of the rules.** REST routes and socket handlers both call
  `services/direct_message_service.py` for delete-for-me / for-everyone (5-minute window), mark-read, the
  single unread definition (`count_unread`), attachment resolution and storage cleanup. All three message
  payload producers (REST history, `new_message`/`message_sent`, `sync_state`) use
  `services/message_serializer.py`, so the client sees one message shape with UTC `Z` timestamps.
* **History** is newest-window-first with a `before_id` keyset cursor; loading it never changes read
  state. Reads are set by the client when messages are actually visible.
* **Idempotent send.** `client_temp_id` is validated and unique per sender (partial unique index); a retry
  returns the original message and does not re-notify the receiver.
* **Reconnect.** The client never stops reconnecting (jittered backoff) and sends the cursor of the newest
  *incoming* message it saw; `sync_state` returns incoming direct messages in pages (`has_more` /
  `next_cursor`).
* **Deleted messages.** Delete-for-everyone sets `is_deleted` and both `deleted_by_*` flags, tombstones the
  body and clears attachments (files are removed from storage unless the message was reported; reports
  keep a content snapshot). Deleted messages are absent from history, search, shared media and unread
  counts; the "[Message deleted]" tombstone is shown live only.
* **Uploads** are tracked in `message_uploads`; a message may only attach its sender's own uploads and a
  daily job removes unattached ones (`BACKGROUND_JOBS.md` §3.3c).
* **Scaling.** Delivery uses Socket.IO rooms over the Redis message queue and presence lives in Redis, so
  instances don't share in-process state for correctness (the 30-second connection cache used for typing
  indicators is a per-process optimisation only). Socket.IO starts on long-polling and upgrades, so a
  load balancer needs session affinity (or clients can be forced to `transports: ['websocket']`); this
  has not been verified against the production proxy. Without `REDIS_URL` the server logs that it is
  single-instance only.

---

## 15. External integrations

| Service | Purpose | Failure handling |
|---|---|---|
| 6 LLM providers | Learnora AI (§11) | Classified retry/fallback across providers and models; graceful non-AI fallback for one feature |
| Cloudinary | Media storage for uploads | — |
| Flask-Mail (SMTP) | Transactional email | Runs inside an RQ job with real retry (§ Background Jobs); raises on failure rather than swallowing it, so RQ's `FailedJobRegistry` actually populates |
| Firebase Cloud Messaging | Push notifications | — |
| Sentry | Error tracking | **Fail-open at every stage** — init failure, missing DSN, or a runtime capture failure all degrade to "no error tracking," never to an app-breaking exception. A `before_send` hook scrubs the three auth cookies and password-hash field names by name before any event leaves the process (`send_default_pii=False` is also explicit, not just the library default) |

---

## 16. Error handling

Covered in §3. The short summary: a typed exception hierarchy (`errors.py`) with six concrete error types, one centralized Flask error handler that converts any of them into the app's existing response envelope, and Sentry capture wired into that same handler for anything ≥500 — with Sentry's own capture call wrapped in a bare `except: pass` so a failure in the *error-reporting path itself* can never become the source of a second, unrelated error.

---

## 17. Reliability mechanisms actually present

![Distributed scheduler locking and denormalized-counter reconciliation — assume failure, detect drift, recover without duplicating work](assets/architecture/reliability-locking-reconciliation.png)

- **Idempotent batch deletes.** `cleanup_expired_activity_feed_job` (§ Background Jobs) deletes expired rows in bounded batches of IDs rather than one unbounded `DELETE ... WHERE`, with one commit per batch. Re-running after a partial failure or a duplicate enqueue simply matches fewer or zero rows on the next batch-select — a correctness no-op, not a special retry path.
- **Atomic counters instead of read-modify-write.** Member counts and similar aggregates are updated via SQL-level atomic expressions, never a Python-side read-then-write that would lose updates under concurrent requests. (Unread counts are not stored counters at all: the unread-notification count is an indexed `COUNT(*)`, §10.)
- **A reconciliation safety net**, not a primary consistency mechanism (§8), running weekly against real `COUNT(*)` queries.
- **Batched queries where N+1 would otherwise creep in.** The connections/leaderboard services batch-load profile data, connection status, and mutual-connection counts via `IN`-clause and `GROUP BY` queries across a whole page of results, rather than querying per-row.
- **Retry policies scoped per job**, not one blanket retry count (§ Background Jobs) — a low-stakes, read-only weekly alert job gets 2 attempts with a fixed 60s backoff; a genuinely important email send gets 3 attempts with escalating backoff.
- **A fail-closed exception, deliberately isolated to one module.** Every Redis consumer in the codebase fails open except `distributed_lock.py` (§13), and that exception is explicitly named and reasoned about rather than left as an inconsistency.

---

## 18. Security

This section is a summary of the mechanisms; **[`SECURITY.md`](SECURITY.md)** is the full treatment — including the specific, documented vulnerability fixes this codebase's auth layer has already been through (a real prior OAuth account-hijack path, a session-fixation gap, a CSRF-forgeable `GET` logout) and the current, honestly-stated open gaps.

- **Password/credential hashing.** Passwords are hashed via Werkzeug's `generate_password_hash`; refresh tokens are hashed at rest (SHA-256) rather than stored raw.
- **File upload validation goes past extension checking.** `upload_validation_service.validate_and_normalize_image()` opens every image upload with Pillow, structurally verifies it, fully decodes the pixel data (catching truncated/corrupt files a shallow verify alone would miss), and re-encodes it to a fresh buffer before it's ever forwarded to storage — the re-encoding step is what strips any embedded script/metadata/polyglot payload, since the output bytes are freshly generated from decoded pixels rather than a copy of the original file. Non-image documents are checked against a small hand-rolled magic-byte signature table rather than trusted by filename extension.
- **CSRF.** A double-submit cookie (`csrf_token`, JS-readable, reissued alongside `access_token`) is issued whenever `ACCESS_TOKEN_HTTPONLY` is on (the default), and the server-side half is enforced: `routes/student/__init__.py::enforce_csrf()` runs as a `before_request` hook on the whole `/student` blueprint, so every state-changing route is covered by default and a mismatched or missing `X-CSRF-Token` header is rejected. A short exempt list (`CSRF_EXEMPT_PATHS` and prefixes) covers routes that run before a `csrf_token` can exist or have no header-capable caller (login, register, onboarding, email verification and password setup/reset, and a few others); `/auth/refresh-token` is deliberately not exempt. `SameSite=Lax` on the auth cookies is defense in depth. See `SECURITY.md` §2.1 and §7.
- **Rate limiting** at both the HTTP layer (Flask-Limiter, named tiers — see `PRODUCT_OVERVIEW.md`) and the WebSocket layer (per-user thread-message and AI-action caps, Redis-backed for cross-instance correctness).
- **PII scrubbing before it leaves the process.** Sentry's `before_send` hook strips the three named auth cookies and password-hash field names, by name, from any captured event.
- **Security headers** (`X-Content-Type-Options`, `X-Frame-Options`, `X-XSS-Protection`, conditional HSTS) are set on every response via an `after_request` hook, with an explicit guard to skip WebSocket upgrade connections (setting headers on an already-upgraded connection raises an `AssertionError` under threading mode).
- **Content moderation.** Post reporting (`PostReport`), user warnings (`UserWarning`), and an admin-only reconciliation-trigger/scheduler-status/AI-provider-status panel (`admin.py`, gated by `admin_required`) exist as real, wired-up mechanisms, not placeholders.

---

## 19. Testing architecture

The unit suite runs under `pytest` (`pytest.ini`: `testpaths = tests/unit tests/integration`, so a bare `pytest` runs both), with a root-level `conftest.py` that sets placeholder environment variables (`SECRET_KEY`, an in-memory SQLite `DATABASE_NEW_URL`, a Redis URL pointing at a port nothing listens on) before any test module is collected — necessary because `config.py`'s `Config` class reads `SECRET_KEY`/`DATABASE_NEW_URL` and raises `ValueError` at class-definition time, i.e. at import time, so these must exist in the environment before pytest imports anything that touches `config.py`.

Redis-dependent code is tested against `fakeredis` rather than a real Redis instance, with one specific added dependency worth noting: `distributed_lock.py`'s `release()` uses a Lua script (`EVAL`) for its atomic compare-and-delete, and `fakeredis` doesn't support `EVAL` without the `lupa` package providing Lua scripting support underneath it — confirmed necessary empirically while writing the distributed-lock test, not a defensive addition. `freezegun` is used for deterministic time-dependent tests (login streaks, token expiry, cooldown windows). `pytest-cov` and `pytest-mock` round out the standard toolchain.

As of this revision the suite is 1,490 passing tests (672 unit, 818 integration) with 2 skipped. Defects found while writing tests were pinned with `xfail(strict=True)` markers; strict mode means fixing a defect fails its test until the marker is removed, so the markers could not go stale, and all of them have since been removed along with their fixes. The integration suite builds the real app via `create_app()` and drives it through the Flask test client against SQLite and `fakeredis`. Both CI workflows run `scripts/check_layering.py` first (the unit job on Python 3.12, the integration job on 3.11).

---

## 20. What changed: the horizontal-scaling refactor

Worth stating plainly, since it's a real before/after in this codebase and matters for anyone evaluating the architecture: this application originally assumed a single process. WebSocket presence and active-thread tracking lived in process-local Python dicts; the scheduler had no cross-process coordination at all; the per-user thread-message rate limit was an in-memory sliding window; HTTP-layer rate limiting had a config variable defined ahead of any code that used it; and — a sharper case than a simple migration — the per-message AI-action rate limiter was declared but never actually wired to anything, so those actions had no rate limit at all.

A dedicated horizontal-scaling pass closed each of these:

| Subsystem | Before | After |
|---|---|---|
| WebSocket presence / active-thread | Process-local dict | Redis, TTL + self-healing index (§14) |
| Thread-message rate limit | In-memory sliding window | `RedisFixedWindowLimiter`, cross-instance |
| Per-message AI-action rate limit | Declared, never read or written — no limit existed | `RedisFixedWindowLimiter`, cross-instance (§11.8) |
| Scheduler job execution | No coordination — every instance fires every job on every tick | Redis distributed lock, fail-closed, exactly one execution per tick (§12) |
| HTTP-layer rate limiting | Config variable defined, unused | Fully wired Flask-Limiter with named tiers, Redis-backed in production, fail-open |
| AI provider failover state | Process-local (separate, earlier migration) | Redis, fail-open, kill-switch reversible |
| Email delivery | In-request `mail.send()` / untracked daemon thread | RQ job with real retry (`email_queue`) |

Two things were left process-local, and they're not the same kind of gap. The actual broadcast mechanics of `broadcast_to_thread`/`notify_user` needed zero changes, because they already just called `socketio.emit(..., room=X)` — that call became cross-instance-correct automatically once `message_queue` was wired into Flask-SocketIO's own Redis pub/sub, with no code change required at the call sites; the same is true of typing-indicator dedup bookkeeping, which only suppresses a redundant client-side re-emit and has no cross-instance correctness requirement to begin with. `_auto_reply_buckets` (§11.8) is different: it's a real, working, process-local rate limiter — gating how often Learnora will reply inside a thread without an explicit `@mention` — that genuinely does have the same cross-instance correctness gap the thread-message and AI-action limiters closed, and is explicitly flagged in the code's own migration notes as the one item still outstanding.

### Running the realtime layer on more than one process (threads audit TH-13)

Socket.IO state that is **per process** (and why it is fine): the sid → user map (`socket_to_user`) and the typing indicator tracker live in the process that owns the connection, which is correct as long as a client keeps one connection to one process. That is why the browser client now connects with `transports: ['websocket']` (`static/js/core/socket.js`): a single WebSocket stays on one process without sticky routing, whereas the default polling-first handshake keeps an Engine.IO session in the process that created it and would need sticky sessions at the load balancer. Override with `window.SOCKET_TRANSPORTS` if a network blocks WebSockets (then configure sticky routing).

Checklist before running more than one web process or instance:

- `REDIS_URL` must be set. It enables the Socket.IO message queue (cross-process emits, room eviction via `close_room`) and is what the rate limiters, presence and AI throttles share. The app logs `[SOCKETIO_NO_MESSAGE_QUEUE]` at start-up when it is missing.
- Set `TRUSTED_PROXY_COUNT` to the number of reverse proxies in front of the app (usually `1`); otherwise every client appears to come from the proxy address and IP-keyed limits share one bucket.
- Prefer the separated topology (`app.py` under Gunicorn + standalone `worker.py`) over `start-all.py`, which runs the Werkzeug development server and is meant for a single small VM. For the Socket.IO threading mode use a threaded worker class, for example `gunicorn -k gthread --threads 100 -w N app:app`.
- AI jobs (Learnora) run on a bounded in-process pool per web process (`THREAD_AI_QUEUE_MAX`, default 32 waiting jobs); the per-user limits are Redis-backed and therefore global.

The practical upshot is that `gunicorn -w N app:app` with `N > 1` is now a safe, supported deployment shape, whereas it previously required `-w 1` specifically to avoid the scheduler and presence-tracking bugs above — with the `_auto_reply_buckets` cap being the one narrow exception, since its per-user limit can still be bypassed by an instance change.

---

*For background job specifics, see [`BACKGROUND_JOBS.md`](BACKGROUND_JOBS.md). For the product surface these systems support, see [`PRODUCT_OVERVIEW.md`](PRODUCT_OVERVIEW.md). For a fast orientation, see [`README.md`](README.md).*
