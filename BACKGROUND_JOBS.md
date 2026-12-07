# Background Jobs & Asynchronous Processing

**Scope:** Every scheduled job, queued job, and background thread that actually ships in this codebase — what triggers it, what it touches, how it fails, and whether it's safe to run twice.

**Audience:** Anyone operating, extending, or reviewing this system.

---

## 1. Why this exists as its own document

StudyHub's asynchronous processing isn't one mechanism — it's three, each solving a different problem, and they interact with each other:

- **APScheduler** — five cron-style jobs, one process decides "it's time," and that decision has to be made exactly once across however many processes are running.
- **RQ (Redis Queue)** — two durable queues for work that shouldn't block an HTTP response and needs a real retry policy if it fails.
- **A bounded thread pool** — for a narrower case (thread AI dispatch) where the constraint is "don't block the WebSocket event loop," not "survive a process restart."

None of these are used interchangeably. Which one a given piece of work uses is a real decision, not an accident of what was convenient at the time — see §6 for how the codebase reasons about that choice explicitly.

```mermaid
flowchart LR
    subgraph Scheduler["APScheduler — in-process, every app.py instance"]
        S1[5 cron jobs]
    end
    subgraph Lock["Redis distributed lock"]
        L1["SET NX EX + Lua compare-and-delete release"]
    end
    subgraph Queues["RQ — Redis-backed, durable"]
        Q1[email_queue]
        Q2[maintenance_queue]
    end
    subgraph Workers["worker.py processes"]
        W1[RQ Worker — forking]
    end
    subgraph Pool["ThreadPoolExecutor — in-process only"]
        P1["_learnora_executor<br/>max_workers=8"]
    end

    S1 -->|acquire before every tick| L1
    S1 -->|2 of 5 jobs enqueue| Q1
    S1 -->|2 of 5 jobs enqueue| Q2
    S1 -->|3 of 5 jobs execute directly, inside the lock| S1
    Q1 & Q2 --> W1
    P1 -.->|"WebSocket handlers submit AI work here —<br/>not RQ, not the scheduler"| P1
```

---

## 2. Scheduled jobs (APScheduler)

All five jobs are registered in `scheduler.py` and run inside every process where `SCHEDULER_ENABLED=true` — which, without the lock described below, would mean every instance fires every job on every tick. The lock is what makes running more than one scheduler-enabled process safe at all.

### 2.1 Distributed locking — the mechanism every job shares

```mermaid
sequenceDiagram
    participant I1 as Instance 1
    participant I2 as Instance 2
    participant R as Redis

    Note over I1,I2: Tick fires simultaneously on both
    I1->>R: SET lock:job_name owner_token_1 NX EX 600
    I2->>R: SET lock:job_name owner_token_2 NX EX 600
    R-->>I1: OK (acquired)
    R-->>I2: nil (already held)
    I1->>I1: Execute job body
    I2->>I2: Log skip, increment consecutive-skip counter, return
    I1->>R: EVAL compare-and-delete (only if value == owner_token_1)
    R-->>I1: Lock released
```

Every job wraps its body in `DistributedLock.acquire()` before doing anything. The lock uses a single atomic `SET key value NX EX ttl` for acquisition — no separate exists-check followed by a set, which would race — and a **Lua script** for release, so the lock is only ever deleted by the exact `owner_token` (`host:pid:uuid4`, fresh per attempt) that acquired it. Without the Lua script, a lock that outlived its TTL and was re-acquired by a different instance could be deleted by the *original* caller's now-late `release()` call, handing the lock to nobody and letting a third instance acquire it mid-tick.

**This is the one deliberate fail-closed exception in an otherwise fail-open codebase.** If Redis is unreachable when `acquire()` is called, it returns "not acquired" and the job is skipped for that cycle — never executed unprotected. The reasoning, stated directly in the code: duplicate leaderboard-snapshot writes or duplicate email sends are worse than a missed tick, so this is the one place the app inverts its "always keep working" default.

Every process that loses the lock race logs the skip. For the weekly/monthly snapshot jobs the winner records a last-success timestamp, and a later skip checks it: if the job has not succeeded for more than two cadences an `[SCHED_JOB_OVERDUE]` error (plus Sentry event) fires, once per cadence, independent of how many instances exist. (A consecutive-skip counter cannot work for a job that ticks once a week: it reset after 24h and could never reach its threshold.) If a tick cannot reach Redis at all, `[SCHED_JOB_BLOCKED_REDIS]` is raised immediately and up to three retries are scheduled ten minutes apart, so a Redis blip at the moment of the tick no longer costs a whole week or month of snapshots. Jobs without a cadence keep the original consecutive-skip counter (five skips raises `logger.error` + Sentry).

**Manual runs take the same lock.** The admin panel's reconciliation button calls `scheduler.job_lock(job_id)` — the single definition of a job's lock key and TTL — and the snapshot button goes through `take_snapshot_exclusive()` (same key), so a manual run can never overlap a scheduled run or another admin's run, on any instance. If the lock is held, or Redis is unreachable, the endpoint answers (`409`, or `503` for the snapshot's unreachable case) and runs nothing.

**Last-run records.** When a locked job finishes, `_run_locked` writes its outcome (`ok`/`error`, finish time, duration, instance) to `sh:1:sched:lastresult:{job_id}` (30-day TTL, fail-open). This is separate from `sh:1:sched:lastrun:{job_id}`, the plain last-success timestamp the overdue check reads. `GET /admin/scheduler` lists every job in `scheduler.SCHEDULED_JOBS` with that record, so the card is the same on every instance and shows when a job last ran and whether it failed; a skipped tick does not overwrite it. Only `running`/`next_run_time` describe the answering instance's own APScheduler.

### 2.2 The scheduled jobs

#### `weekly_leaderboard_snapshot`
- **Purpose:** Writes weekly `LeaderboardSnapshot` rows (global rank, department rank, score) used for "you moved up 3 places this week" trend indicators.
- **Trigger:** Cron — every Sunday at 00:05 UTC.
- **Processing:** Executes directly inside the lock, calling `leaderboard_service.take_snapshot("weekly")`. This is exactly the job the distributed lock's fail-closed design exists for; a duplicate run produces duplicate snapshot rows for the same period, corrupting the trend calculation that reads "most recent two snapshots" off this table.
- **Idempotency:** Not idempotent by itself — relies entirely on the lock preventing concurrent execution, which is why this lock fails closed rather than open.

#### `monthly_leaderboard_snapshot`
- **Purpose:** The monthly counterpart to the job above — same `take_snapshot()` function, called with `"monthly"` instead of `"weekly"`, writing the monthly trend baseline.
- **Trigger:** Cron — the 1st of each month at 00:10 UTC.
- **Processing / idempotency:** Identical reasoning to `weekly_leaderboard_snapshot` — the job's own docstring says as much rather than duplicating the explanation.

#### `counter_reconciliation`
- **Purpose:** Weekly safety net comparing every denormalized counter (`comment_count`, `view_count`, `bookmark_count`, `Thread.member_count`, etc.) against a real `COUNT(*)` over the underlying rows.
- **Trigger:** Cron — every Sunday at 00:20 UTC, deliberately offset 15 minutes after the weekly snapshot job's 00:05 slot so the two don't contend for database load in the same window.
- **Processing:** Executes directly inside the lock, calling `reconciliation_service.reconcile_denormalized_counts()`.
- **Behavior on drift:** Split by counter type (see `ARCHITECTURE.md` §8) — display-only counters are silently corrected; `Thread.member_count` is **alert-only**, logged but never auto-corrected, because it gates a real capacity check elsewhere and auto-correcting risks masking an active over-admission bug rather than surfacing it.
- **Idempotency — and a distinction worth keeping precise:** the job's own code comments draw a real line between what this lock is doing here versus what it's doing for the snapshot jobs. The reconciliation work is naturally idempotent on its own (recompute, then update only if different), so the lock here isn't closing a correctness gap the way it is for the snapshot jobs — it exists purely to avoid two instances redundantly running the same full-table scan concurrently, not to prevent a duplicate write from corrupting data.

#### `activity_feed_cleanup`
- **Purpose:** Deletes `ActivityFeed` rows past their promised 24-hour `expires_at`. The model's own docstring promises 24-hour expiry, but nothing previously enforced that at the storage layer — the activity feed's read path (`homework_system.get_activity_feed`) only ever filtered expired rows out at read time, meaning expired rows accumulated indefinitely until this job existed.
- **Trigger:** Cron — daily at 03:00 UTC. Fires the locked tick, which then enqueues the real work onto `maintenance_queue` rather than executing inline — see §3.1 for why this one (and the job below) are dispatched to RQ instead of run directly, unlike the three jobs above.
- **Processing:** `cleanup_expired_activity_feed_job` — full detail in §3.1.
- **Idempotency:** Genuinely idempotent, by construction rather than by accident (§3.1).

#### `auth_cleanup`
- **Purpose:** Removes authentication leftovers: sign-ups whose email was never verified (so nobody can occupy another person's address forever) and expired one-time/refresh tokens (so the token tables do not grow without bound).
- **Trigger:** Cron — daily at 03:30 UTC. Fires the locked tick, which enqueues `purge_stale_auth_data_job` onto `maintenance_queue` (§3.3a).
- **Idempotency:** Genuinely idempotent — the deletion conditions are the idempotency check.

#### `help_request_expiry`
- **Purpose:** Flips every `HelpRequest` that is still `active` but past its `expires_at` to `expired`. Before this job, expiry was only applied lazily when someone tried to volunteer, so abandoned requests stayed `active` forever.
- **Trigger:** Cron — every 15 minutes (`*/15`). Same locked tick → `maintenance_queue` dispatch pattern as `activity_feed_cleanup` (§3.1), so multiple scheduler-enabled instances never duplicate it.
- **Processing:** `expire_help_requests_job` — one conditional `UPDATE help_requests SET status='expired' WHERE status='active' AND expires_at < now()`. Bounded by the number of currently-active requests (a partial unique index allows at most one active request per user).
- **Idempotency:** Genuinely idempotent by construction — a duplicate or re-run matches zero rows. Retry policy: 2 attempts, 30s fixed backoff (`HELP_REQUEST_EXPIRY_RETRY` in `job_specs.py`); the next 15-minute tick self-heals regardless.

#### `ai_archive_purge`
- **Purpose:** Enforces the retention policy for conversations a student deleted. "Delete" is a soft delete (`is_archived`, stamped with `archived_at`); after `AI_ARCHIVE_RETENTION_DAYS` (default 30) the row and the Cloudinary files its messages referenced are permanently removed.
- **Trigger:** Cron — daily at 03:45 UTC. Fires the locked tick, which enqueues `purge_archived_ai_conversations_job` onto `maintenance_queue` (§3.3b).
- **Idempotency:** Genuinely idempotent — the deletion condition is the guard.

#### `message_upload_sweep`
- **Purpose:** Removes direct-message files that were uploaded but never attached to a message (abandoned composition, closed tab, failed send), so they do not accumulate in Cloudinary forever.
- **Trigger:** Cron — daily at 04:00 UTC. Fires the locked tick, which enqueues `purge_orphan_message_uploads_job` onto `maintenance_queue` (§3.3c).
- **Idempotency:** Genuinely idempotent — only unattached uploads older than 24 hours are selected, and a row is deleted only after its file is gone.

#### `stale_ai_conversation_alert`
- **Purpose:** A read-only, non-destructive alert — counts archived `AIConversation` rows past a staleness threshold (180 days — far beyond the purge job's retention window, so anything counted means the purge is not keeping up) and logs both the count and an approximate total-message figure as a storage-growth signal. Deletes nothing.
- **Trigger:** Cron — every Sunday at 00:25 UTC, offset 5 minutes after `counter_reconciliation`'s 00:20 slot for the same load-contention reasoning.
- **Processing:** Fires the locked tick, which enqueues `alert_stale_ai_conversations_job` onto `maintenance_queue` — full detail in §3.2.
- **Design note:** This job deliberately mirrors `reconciliation_service.py`'s own "alert vs. auto-correct" split for capacity-gating counters (§2.2 above), applied to a new situation of the same shape — surfacing a number worth knowing about without the job unilaterally deciding a retention or deletion policy on the application's behalf.

#### `notification_cleanup`
- **Purpose:** Retention for the `notifications` table, which nothing used to prune.
- **Trigger:** Cron — daily at 04:10 UTC.
- **Processing:** Enqueues `purge_old_notifications_job` on the maintenance queue (§3.3d); the scheduler tick itself only enqueues, under the same distributed lock as the other jobs.
- **Idempotency:** A second run finds nothing past the cutoffs.

---

## 3. RQ queues

```mermaid
flowchart LR
    subgraph Producers
        A[send_email_job callers<br/>welcome, verification, password reset...]
        B[Scheduler: activity_feed_cleanup tick]
        C[Scheduler: stale_ai_conversation_alert tick]
    end
    A -->|enqueue| EQ[("email_queue")]
    B -->|enqueue| MQ[("maintenance_queue")]
    C -->|enqueue| MQ
    EQ --> WK["worker.py<br/>RQ Worker (forking), listens on both queues"]
    MQ --> WK
    WK -->|success| DONE[Job marked finished]
    WK -->|exhausted retries| FAILED["RQ FailedJobRegistry<br/>(inspectable, not silently dropped)"]
```

Four named queues, all consumed by the same `worker.py` process (or several, for horizontal scale) and by `start-all.py`'s in-process worker thread: `email_queue`, `push_queue` (phone push notifications, §3.3e), `badge_queue` (per-user badge evaluation, §3.3f) and `maintenance_queue`. Separating them by name — rather than one generic queue — means a burst of email sends can't starve maintenance jobs behind it in the same FIFO line, and vice versa.

### 3.1 `send_email_job`

- **Purpose:** Delivers transactional email (welcome, email verification, password reset, and other notification emails) off the request path.
- **Trigger:** Any code path calling `utils.send_email_now(..., async_send=True)` — which is the default and the path essentially every caller in the codebase uses. `auth.py`'s registration and password-reset flows, and the general notification email helpers, all funnel through this rather than each hand-rolling its own send.
- **Input:** Recipient address, subject, rendered HTML body.
- **Processing:** Calls `Flask-Mail`'s `mail.send()` inside an app context established by the job body (RQ jobs run outside any request context, so the app context has to be created explicitly).
- **Retry policy:** Configured via `job_specs.py` — per-job retry counts and backoff live in one place rather than being hardcoded at each `enqueue()` call site, so the policy for "how hard should we retry an email send" is visible and adjustable without hunting through call sites.
- **Failure handling:** The job body **raises** on failure rather than catching and swallowing the exception — this is deliberate: if `send_email_job` caught its own exceptions, RQ would see every attempt as "succeeded" and the job would never land in RQ's `FailedJobRegistry`, silently discarding a failed email send with no operational visibility. Letting the exception propagate is what makes exhausted retries actually observable.
- **Idempotency:** Not inherently idempotent — a retried send can, in principle, deliver a duplicate email if the first attempt actually succeeded but failed to report success (e.g., a network drop after the SMTP transaction completed). This is an accepted trade-off for transactional email, where a duplicate is a minor annoyance and a lost password-reset email is a real support problem.

### 3.2 `cleanup_expired_activity_feed_job`

- **Purpose:** The RQ-side body of the scheduled `activity_feed_cleanup` tick (§2.2). Deletes `ActivityFeed` rows whose `expires_at` has passed — making the model's own documented 24-hour-expiry promise actually true at the storage layer, rather than only enforced by the read path filtering expired rows out.
- **Trigger:** Enqueued by the daily scheduler tick, not run inline inside the locked tick.
- **Why this one is dispatched to RQ instead of executed directly, unlike the three scheduled jobs that run inline:** deleting an unbounded number of expired rows in one transaction is exactly the kind of open-ended, potentially-slow operation the scheduler's lock is a bad place to hold — the lock has a fixed TTL, and a genuinely large backlog of expired rows could, in principle, run long enough to threaten that TTL. Handing it to RQ moves the actual deletion work off the time-boxed scheduler tick and onto a queue with no such constraint.
- **Processing:** Deletes in **bounded batches** of 5,000 IDs at a time rather than one unbounded `DELETE ... WHERE expires_at < now()`, committing once per batch. A second safety valve caps the whole job run at 200 batches (1,000,000 rows) — if more than that is pending, the job stops and logs a warning rather than monopolizing a worker slot indefinitely, deliberately leaving the remainder for the next scheduled run.
- **Idempotency:** Genuinely idempotent, by construction rather than by accident — each batch selects rows still matching the expiry condition and deletes exactly those; re-running after a partial failure (a crash mid-batch, a duplicate enqueue) simply finds fewer or zero matching rows on the next pass. There's no "have I already processed this row" bookkeeping to get wrong, because the deletion condition itself is the idempotency check.

### 3.3a `purge_stale_auth_data_job`

- **Purpose:** Daily retention for authentication data (audit AUD-06/AUD-20).
- **Accounts:** deletes users with `email_verified = false`, `status = pending_verification`, no `google_id` and `joined_at` older than 7 days (`UNVERIFIED_ACCOUNT_RETENTION_DAYS`), together with the rows created at registration (profile, welcome notification, activity row, tokens). Each account is deleted inside its own savepoint, so one unexpected dependent row cannot block the rest (it is logged as `[AUTH_CLEANUP_SKIPPED]`). Verified, Google-linked, onboarding and approved accounts are never touched.
- **Tokens:** deletes password-reset, email-verification and refresh tokens that expired more than 30 days ago (`AUTH_TOKEN_RETENTION_DAYS`); refresh-token successor links are cleared first so the self-referencing foreign key cannot block the delete.
- **Bounds:** batches of 200 accounts (at most 50 batches per run) and 1,000 tokens per delete, one commit per batch.
- **Idempotency:** Genuinely idempotent; a second run finds nothing to delete. Returns `{accounts_deleted, accounts_skipped, tokens_deleted}` on its RQ job record.

### 3.3c `purge_orphan_message_uploads_job`

- **Purpose:** Storage hygiene for direct-message attachments (audit MSG-24). `POST /student/messages/resources/upload` stores the file and records a `message_uploads` row; `send_message` marks the row `attached_at` when the file becomes part of a message.
- **Selection:** rows with `attached_at IS NULL` and `created_at` older than 24 hours (`MESSAGE_UPLOAD_ORPHAN_AFTER_HOURS`, a flagged default).
- **Order of operations:** the file is destroyed in Cloudinary first (`not found` counts as gone); the tracking row is deleted only when that succeeded, so a storage outage leaves the rows for the next run instead of orphaning files permanently.
- **Bounds:** batches of 200, at most 50 per run; stops early if storage rejects an entire batch.
- **Idempotency:** Genuinely idempotent. Returns the number of uploads removed.

### 3.3 `alert_stale_ai_conversations_job`

- **Purpose:** A read-only storage-growth signal, not a cleanup job — it counts archived `AIConversation` rows whose `last_message_at` is older than a 180-day threshold, plus an approximate total-message count across those rows (used as a cheap proxy for the size of the unbounded JSON `messages` blob each conversation stores, without computing real byte sizes in SQL), and logs both. **It never deletes anything.**
- **Trigger:** Enqueued by the weekly `stale_ai_conversation_alert` scheduler tick.
- **Why this exists as an alert rather than an auto-cleanup job:** it mirrors the "alert vs. auto-correct" split `reconciliation_service.py` applies to capacity-gating counters (§2.2). The retention policy itself is now enforced by `purge_archived_ai_conversations_job` (§3.3b, 30 days by default), so this alert is the backstop: archived rows older than its 180-day threshold mean the purge is failing or falling behind and deserve a look.
- **Processing:** Two aggregate queries (a `COUNT` and a `SUM`) against `AIConversation`, filtered on a composite index (`idx_ai_conv_archived_last_msg`) added specifically alongside this job — neither filtered column had an index before.
- **Idempotency:** Trivially idempotent — it's a read-only aggregate query with no side effect to duplicate.

### 3.3b `purge_archived_ai_conversations_job`

- **Purpose:** Permanently deletes AI conversations archived more than `AI_ARCHIVE_RETENTION_DAYS` (default 30) ago and then deletes their uploaded files (`ai-uploads/…` public ids found in each message's `attachments`).
- **Order:** Rows are deleted and committed first, files second — a failed file delete leaves a stray file (logged with its public id), never a conversation that points at a missing file.
- **Legacy rows:** archived rows with no `archived_at` (archived before the column existed) are stamped "now" on first sight and get a full retention window; the Alembic revision `d8e5f2a1b7c4` does the same at migration time.
- **Bounds:** 100 conversations per batch, at most 50 batches per run; a backlog drains over successive daily runs.
- **Returns:** `{purged, assets_deleted, assets_failed, stamped}`.
- **Idempotency:** A second run finds nothing past the cutoff.

### 3.3d `purge_old_notifications_job`

- **Purpose:** Bounded retention for notifications. Deletes **read** notifications older than `NOTIFICATION_READ_RETENTION_DAYS` (60), **unread** ones older than `NOTIFICATION_UNREAD_RETENTION_DAYS` (365), and anything beyond a user's newest `NOTIFICATION_PER_USER_CAP` (1000).
- **Bounds:** 1000 rows per batch with one commit each, at most 200 batches per criterion, and at most 200 over-cap users per run; a backlog drains over successive daily runs.
- **Returns:** `{read_deleted, unread_deleted, over_cap_users, over_cap_deleted}`.
- **Idempotency:** A second run finds nothing past the cutoffs. The thresholds are constants at the top of the notification section of `maintenance_jobs.py`.

### 3.3e `deliver_push_notification_job`

- **Purpose:** Sends one Firebase Cloud Messaging push for one committed notification. Enqueued by `notification_service.notify()` **after** the caller's transaction commits (never for a rolled-back one), and only in processes where Firebase is configured, so the web request never waits on Firebase.
- **Arguments:** plain values only (`user_id`, title, body, link, type, notification id). The device token is **not** put on the queue: the job reads the user's *current* token, so a token cleared at logout or replaced by a newer registration is respected.
- **Outcomes:** `sent`; `no_token`; `unregistered` (the token is dead, so it is removed unless the user registered a newer one while the job ran); a transient failure **raises** so RQ retries it (`PUSH_DELIVERY_RETRY`). After the retries the notification still exists in the app, so giving up is fine.
- **Needs:** the worker must have `FIREBASE_CREDENTIALS_PATH` (see README); without it the job is never enqueued.

### 3.3f `check_badges_job`

- **Purpose:** Evaluates every active badge for one user and awards what they have earned (`services/jobs/badge_jobs.py`). Enqueued by `badge_triggers.schedule_badge_check()` **after** the triggering transaction commits (post created, login, connection made, thread created/joined, helpful mark, reputation level change); a failed enqueue is logged and swallowed, and the next trigger or `POST /badges/check-all` catches the user up.
- **Arguments:** `user_id` only.
- **Idempotency:** already-earned badges are skipped and a concurrent duplicate award is absorbed by `UNIQUE(user_id, badge_id)`, so retries and double-enqueues are harmless.

### 3.3g `delete_storage_assets_job`

Maintenance queue. Enqueued **after the commit** of a post deletion (author route and moderator
removal) with the Cloudinary assets (`{public_id, resource_type}`) referenced by the post and its
comments. Idempotent (an asset that is already gone counts as success); raises if any asset could not
be deleted so `STORAGE_CLEANUP_RETRY` (3 attempts, 30 s then 5 min) engages. If Redis/the queue is
unavailable the caller falls back to one best-effort inline attempt so files aren't leaked just because
Redis is down. Takes plain values only, like every job here.

### 3.4 Retry configuration (`job_specs.py`)

Retry policy is scoped per job, not a single blanket setting applied to every queue. A low-stakes, easily-repeated job and a user-facing email send don't warrant the same number of attempts or the same backoff curve, and `job_specs.py` exists specifically so that distinction is visible in one place rather than buried at each individual `enqueue()` call:

| Job | Attempts | Backoff |
|---|---|---|
| `send_email_job` | 3 | `[10, 60]` — escalating |
| `cleanup_expired_activity_feed_job` | 3 | `[30, 300]` — escalating |
| `alert_stale_ai_conversations_job` | 2 | `[60]` — fixed |
| `purge_stale_auth_data_job` | 3 | `[30, 300]` — escalating (`AUTH_CLEANUP_RETRY`) |
| `purge_archived_ai_conversations_job` | 3 | `[30, 300]` — escalating (`AI_ARCHIVE_PURGE_RETRY`) |
| `purge_orphan_message_uploads_job` | 3 | `[30, 300]` — escalating (`MESSAGE_UPLOAD_SWEEP_RETRY`) |
| `purge_old_notifications_job` | 3 | `[30, 300]` — escalating (`NOTIFICATION_CLEANUP_RETRY`) |
| `deliver_push_notification_job` | 2 | `[10, 60]` — escalating (`PUSH_DELIVERY_RETRY`) |
| `check_badges_job` | 3 | `[10, 60]` (`BADGE_CHECK_RETRY`) — idempotent, so retries are safe |

The email job's tighter initial backoff (10s) reflects that a transient SMTP hiccup is often gone within seconds; the cleanup job's wider spread (30s → 300s) gives more room for whatever caused a batch delete to fail — a lock contention, a transient connection drop — to clear before retrying a heavier operation.

---

## 4. `worker.py` — the RQ worker process

```mermaid
sequenceDiagram
    participant Op as Operator
    participant WP as worker.py main()
    participant Env as Environment
    participant RQ as RQ Worker

    Op->>WP: python worker.py
    WP->>Env: Check SCHEDULER_ENABLED
    alt SCHEDULER_ENABLED is true
        WP->>Op: Log error, exit(1)
        Note over WP: Prevents this process from also<br/>becoming a scheduler-lock participant
    else SCHEDULER_ENABLED is false/unset
        WP->>RQ: Instantiate Worker([email_queue, push_queue, badge_queue, maintenance_queue])
        RQ->>RQ: work(burst=False) — block, process jobs as they arrive
    end
```

`worker.py` is meant to run as an independent, horizontally-scalable deployable, separate from the API process. Its one notable piece of defensive engineering: **it refuses to start if its own environment has `SCHEDULER_ENABLED` set to true.** A worker process running the scheduler alongside its normal job-processing duties would silently join the distributed-lock race described in §2.1 for zero benefit — every additional scheduler-enabled process is one more instance that can win a given tick's lock and then do nothing useful with it, while adding one more competitor for every other legitimate scheduler instance. Rather than let this happen quietly and get discovered later from scheduler logs, `worker.py`'s startup path checks this explicitly and exits immediately with a clear log line if the guard trips — the failure mode is "the process won't start," not "the process starts and something's subtly wrong."

The worker uses RQ's default forking `Worker` (not `SimpleWorker`) — appropriate here because a dedicated worker process has no other in-process threads whose state a fork could corrupt, unlike the combined-process mode described below.

---

## 5. Combined-process mode (`start-all.py`)

For deployments where running three separate processes (API, worker, and — implicitly — the in-process scheduler) isn't practical, `start-all.py` runs all three inside one process tree: the Flask/SocketIO app on the main thread (identical to running `app.py` directly), an RQ worker on a background thread, and the scheduler in-process exactly as it already runs whenever `SCHEDULER_ENABLED=true`.

This does not replace the separated-process deployment — both entry points share the same `create_app()` factory unmodified, and choosing one doesn't change the other's behavior. Two things make the combined mode correct rather than a naive "just spawn a thread" hack:

**It uses RQ's `SimpleWorker`, not the default `Worker`, specifically because it runs inside a thread of an already-multi-threaded process.** The default `Worker` forks (`os.fork()`) to isolate each job — safe in a dedicated, otherwise-single-purpose process, but a well-documented hazard inside a process that already has other threads running (only the forking thread survives in the forked child; every other thread's state is silently gone). `SimpleWorker` runs jobs in-thread with no fork, which is the correct trade-off specifically for this combined-process case.

**RQ's signal handling is deliberately disabled on the worker thread.** `SimpleWorker.work()` calls `_install_signal_handlers()` internally, and `signal.signal()` only works from the main thread of the main interpreter — calling it from a background thread raises `ValueError` before a single job is processed. `start-all.py` subclasses `SimpleWorker` to override that method into a no-op, and installs its own `SIGINT`/`SIGTERM` handlers on the actual main thread instead, which then defer to `socketio.run()`'s own shutdown path. The worker thread itself runs as a daemon thread, so process exit is never blocked waiting on it.

`SCHEDULER_ENABLED` is set to default `true` specifically for this entry point (via `os.environ.setdefault`, before any app modules are imported — `config.py` reads this at class-definition/import time) — this is the one context where a worker-like process and the scheduler are meant to coexist, which is exactly the combination `worker.py`'s own startup guard (§4) exists to prevent in the separated-process deployment.

---

## 6. The narrower case: `_learnora_executor` (not RQ, not the scheduler)

Thread AI dispatch (`@mention` triggers, meeting-notes generation, per-message AI actions — see `ARCHITECTURE.md` §11) runs on a dedicated, bounded `ThreadPoolExecutor(max_workers=8)`, not RQ and not raw unbounded `threading.Thread` calls.

This is a genuinely different problem from the RQ jobs above, and the codebase treats it as such rather than reaching for the same tool by default. AI dispatch from a WebSocket handler needs to **not block the event loop** handling that WebSocket connection — an inline, synchronous AI call would freeze message delivery for every other user sharing that connection's event loop while the AI call is in flight. It does not need queue durability across a process restart, since a lost mid-flight AI reply is a bounded, low-stakes UX gap (the user can just re-send the trigger), not a lost transactional email or a duplicated database write. A bounded thread pool solves the actual constraint (don't block the loop) without the operational overhead RQ would add for a job that doesn't need to survive a crash — and `max_workers=8` caps the concurrent AI call count so a burst of simultaneous `@mention`s across many threads can't spawn unbounded concurrent outbound HTTP calls to the AI providers.

---

## 7. What's explicitly not idempotent, and why that's an accepted trade-off

Not every job here is idempotent, and the ones that aren't are exceptions worth naming rather than hiding:

- **`weekly_leaderboard_snapshot`** and **`monthly_leaderboard_snapshot`** are protected twice: the distributed lock stops concurrent runs (fail closed), and the database enforces one snapshot per user/type/UTC day with a unique index on `(user_id, snapshot_type, snapshot_date)` plus `INSERT ... ON CONFLICT DO NOTHING`, so a run that slips past the lock cannot write duplicates. The manual admin trigger (`POST /student/leaderboard/snapshot`) takes the same lock key via `take_snapshot_exclusive()` and answers 409 if a run is in progress, 503 if the lock cannot be checked.
- **`send_email_job`** can, in a narrow failure window (the SMTP transaction succeeds but the success signal is lost before RQ records it), deliver a duplicate email on retry. Accepted trade-off: a duplicate transactional email is a minor annoyance; a silently-dropped password-reset email is a real support burden.

Everything else in this document — `counter_reconciliation`, `cleanup_expired_activity_feed_job`, `alert_stale_ai_conversations_job` — is idempotent by construction: each is either a comparison-and-correct pass, a batched deletion keyed off a condition rather than a "have I done this yet" flag, or a read-only query with no side effect to duplicate in the first place.

---

*For the Redis roles these jobs depend on (distributed lock, cache, presence), see [`ARCHITECTURE.md`](ARCHITECTURE.md) §13. For the AI dispatch these background systems support, see [`ARCHITECTURE.md`](ARCHITECTURE.md) §11.*
