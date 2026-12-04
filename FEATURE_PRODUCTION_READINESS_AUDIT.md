# Feature Production-Readiness Audit — Posts

| | |
|---|---|
| **Feature audited** | Posts (create / edit / delete, feed & discovery, reactions, views, comments, solved state, tags, resources, reporting, post-attached threads, post AI helpers) |
| **Repository / commit** | `Devpaul-01/StudyHub` @ `7fbdaf36d336f478fd15c2c0e388a5bf7142568c` |
| **Audit date** | 2026-11-20 |
| **Mode** | Read-only investigation. No application source, config, dependency or DB state was modified. Verification scripts live outside the repo (`/tmp/audit_verify/`, copy delivered alongside this report). |

---

## 0. Scope, method and limits of this audit

**In scope:** `routes/student/posts/{crud,comments,discovery,ai,bookmarks}.py`, `services/{post_service,post_hydration_service,reputation_service,reconciliation_service}.py`, the post/comment models in `models.py`, the feed SPA (`templates/post/feed2.html`, `static/js/feed/*`), the post page (`static/js/post-view/*`), and the dependencies they touch (rate limiting, threads creation, notifications, search tags endpoint).

**How findings were verified.** 103 existing posts-related integration tests were run (all pass). I then wrote 39 throwaway tests (`audit_verification_tests.py`) that each assert the *defective* behaviour — a pass means the problem was reproduced. Every finding below carries one of these evidence labels:

| Label | Meaning |
|---|---|
| **REPRODUCED** | Reproduced by an executed test in the repo's SQLite + fakeredis test harness. |
| **REPRODUCED (FK-on SQLite)** | Reproduced with SQLite `PRAGMA foreign_keys=ON` as a stand-in for Postgres FK enforcement. Not run on Postgres itself. |
| **CODE EVIDENCE** | Established by reading the code path; not executed. |
| **UNVERIFIED RISK** | Plausible from the code; I could not confirm it. |

**What I did *not* do (be aware when using this as a spec):**
- Never ran against PostgreSQL. Postgres-specific behaviours (string-length errors, row-lock contention, `JSONB` operators) are inferred.
- Race conditions were **not reproduced under real concurrency**; the in-memory SQLite harness serialises requests. For the counter races I verified the *emitted SQL shape* (F-09), which makes the lost-update deterministic under READ COMMITTED when two transactions interleave.
- XSS (F-01) was not executed in a browser. I verified (a) the server stores and returns raw HTML and (b) the feed template interpolates it into `innerHTML` unescaped.
- Alembic migrations were not inspected; index information is taken from `models.py` only.
- `routes/student/posts/bookmarks.py` / `bookmark_service.py` were reviewed for patterns only (they are the best-written part of this feature and serve as the reference implementation, see F-09). The `/posts/resource/upload` endpoint, `post-view.js` beyond its escaping behaviour, `feed.modals`, Cloudinary configuration, and admin/moderation tooling (if any exists outside this repo) were not audited in depth.
- Production data volumes, deployment topology (worker count, proxies/CDN) and monitoring setup are unknown to me.

---

## 1. Executive Summary

**Assessment: Critical issues found. Not production-ready in its current state.**

31 findings: **1 Critical, 6 High, 15 Medium, 9 Low** (distribution counted from §3).

**Most important findings**
1. **F-01 Stored XSS (Critical).** The server never sanitises post or comment content, and the main feed card template writes `title`, `excerpt`, tags, author name, comment text, resource URL and filename into `innerHTML` unescaped. There is no CSP. `post-view.js` escapes correctly, so the vulnerability is specific to the feed.
2. **F-02 / F-03 / F-21 Post deletion is unsafe.** Deleting a post fails outright if it has been reported or if any comment has a "helpful" mark (FK violation), and when it succeeds it silently destroys the attached group thread with every member's messages, leaves orphaned Cloudinary files, dangling notifications and stale bookmark-folder counters.
3. **F-04 Reputation can be farmed without limit** by toggling likes at the 10-like milestone, and by mark/unmark of solutions (+15 each) and helpful marks (+3 each).
4. **F-05 The "per-user" rate limits are actually per-IP.** One noisy client (or one campus NAT) throttles everyone sharing the IP — confirmed: user B received a 429 immediately after user A exhausted the bucket.
5. **F-06 Trending feed pagination is broken** (duplicates and skipped posts).
6. **F-07 Threads created with a post are inconsistent**: the author is not a member of their own thread, `max_members` is unvalidated (`-5` accepted), and the weekly reconciliation job reports drift for every such thread.

**Major reliability / scalability concerns**
- All post counters (likes, comments, replies, views, `total_posts`, reputation) are updated with Python-side read-modify-write, not atomic SQL. Under multiple workers they will lose updates (F-09). Bookmarks already use the correct atomic pattern, so the fix is local and low-risk.
- Check-then-insert patterns (reactions, follows, comment likes) turn concurrent duplicates into HTTP 400 "Failed to …" instead of idempotent success.
- Unexpected exceptions are returned as **HTTP 400**, not 5xx (`error_response()` defaults to 400), and `get_feed` swallows exceptions without logging. 5xx-based alerting will not see feature failures (F-12).
- Three independent, uncached full-table tag scans; one is public and unauthenticated; one poisoned tag breaks them all (F-16).

**Is it safe to consider production-ready?** No. F-01 alone blocks release. F-02–F-07 are user-visible data-loss or correctness bugs in core flows.

**What is good:** counter reconciliation + distributed-locked scheduler exist; bookmarks are idempotent and use atomic SQL; hydration service batches queries for the feed; the existing test suite is green and reasonably broad for happy paths.

---

## 2. Feature Architecture and Execution Flow

### 2.1 Components

| Layer | Components |
|---|---|
| Frontend (active) | `templates/post/feed2.html` (only post template rendered, via `routes/student/profile.py`), `static/js/feed/{feed.api,feed.state,feed.init,feed.events,feed.render,feed.templates,feed.utils}.js`; post page `templates/post-view.html` + `static/js/post-view/post-view.js` |
| API | `posts_crud_bp` (`crud.py`), `posts_comments_bp` (`comments.py`), `posts_discovery_bp` (`discovery.py`), `posts_ai_bp` (`ai.py`), `posts_bookmarks_bp` (`bookmarks.py`) aggregated in `routes/student/posts/__init__.py`, mounted under `/student` |
| Services | `post_service.py` (spam check, mentions, activity, tag helpers), `post_hydration_service.py` (feed card batching), `reputation_service.py`, `reconciliation_service.py`, `notification_service`, `bookmark_service.py` |
| Models | `Post`, `Comment`, `CommentLike`, `CommentHelpfulMark`, `PostReaction`, `PostView`, `PostFollow`, `PostReport`, `PostEvent`, `Mention`, `Bookmark`/`BookmarkFolder`, `Thread` (+ `ThreadMember`, `ThreadMessage`), `ReputationHistory`, `Notification`, `UserActivity` |
| Infrastructure | PostgreSQL (prod), Redis (rate limiting storage, cache, scheduler lock), APScheduler (weekly reconciliation, distributed Redis lock), Cloudinary (resource files), external AI provider (AI endpoints) |

### 2.2 Key endpoints (all under `/student`)

`GET /posts/feed` (crud.py:96) · `POST /posts/create` (:1043) · `GET /posts/<id>` (:1262) · `PATCH /posts/<id>/edit` (:1378) · `DELETE /posts/<id>` (:1463) · `POST /posts/<id>/react` (:226) · `POST /posts/<id>/view` (:912) · `GET /posts/<id>/metrics` (:937) · `POST /posts/<id>/report` (:996) · `POST|DELETE /posts/<id>/follow` · `POST /posts/<id>/mark-solved|unmark-solved` (:1536/:1564) · `GET /posts/<id>/options-menu` (:608) · `GET /posts/<id>/quick-view` (:1208) · `GET /posts/by-type` (:443) · `GET /posts/by-status` (:708) · `GET /posts/my-posts` · `POST /posts/resource/upload` (:297); comments: `POST /comments/create` (:512), `GET /posts/<id>/comments` (:691), edit/delete/like/mark-helpful, `mark-solution|unmark-solution` (:117/:75); discovery: `GET /posts/tags` (:359), `GET /posts/tags/<tag>` (:108), `GET /posts/<id>/resources`, `GET /comments/<id>/resources`; AI: `ask-learnora`, `refine`, `apply-refinement`; bookmarks: PUT/DELETE/POST variants.

### 2.3 End-to-end flow

```mermaid
flowchart TD
  U[User action in feed2.html] --> S[feed.state / feed.events.js]
  S -->|fetch + CSRF header| RL{Flask-Limiter<br/>key = user_or_ip_key}
  RL -->|key evaluated BEFORE token_required → falls back to IP| TR[token_required]
  TR --> V[Route validation in crud.py / comments.py]
  V --> BL[Business logic<br/>post_service / reputation_service]
  BL --> DB[(PostgreSQL)]
  BL -->|counters: ORM read-modify-write| DB
  BL --> N[notification_service]
  BL -.->|weekly| REC[reconciliation job<br/>Redis distributed lock]
  REC -->|blind overwrite of counters| DB
  DB --> H[post_hydration_service<br/>batched feed cards]
  H --> R[JSON response]
  R --> T[feed.templates.js createPostCard]
  T -->|template literal, no escaping| IH[container.innerHTML]
  U2[Post page] --> PV[post-view.js<br/>escapes output]
  PV -->|GET /posts/id → views_count++| DB
```

**Creation:** `check_spam` → validate title/text/tags → insert `Post` → optional `Thread` (no creator member) → `detect_and_create_mentions` → `update_user_activity`, `total_posts += 1` → commit.
**Feed:** cursor on `posted_at` for all filters (including trending) → `hydrate_post_cards` (batched likes/bookmarks/follows/threads/comment previews).
**Interactions:** like = toggle (`PostReaction` row + `positive_reactions_count` ORM increment + milestone reputation check); view = `POST /view` (dedupe in Python) plus separate unconditional increment on `GET /posts/<id>`.
**Delete:** `db.session.delete(post)` relying on ORM cascades (comments, reactions, bookmarks, **threads**).

---

## 3. Findings and Issues

Legend — *Evidence class:* REPRODUCED / REPRODUCED (FK-on SQLite) / CODE EVIDENCE / UNVERIFIED RISK. Test IDs (`V##`) refer to `audit_verification_tests.py`.

---

### F-01 — Stored XSS in the feed (no server sanitisation, unescaped `innerHTML`)
- **Severity:** Critical · **Category:** Security · **Evidence:** server round-trip REPRODUCED (V12); sink CODE EVIDENCE; browser execution not performed
- **Location:** `static/js/feed/feed.templates.js` (post card template: `post.title`, `post.excerpt || post.text_content`, tags, resource `url`/`filename`, author name, comment preview text), `static/js/feed/feed.render.js:112` (`container.innerHTML = html`), `routes/student/posts/crud.py:create_post/edit_post`, `comments.py:create_comment/edit_comment`. No `bleach`/escape use anywhere in the posts routes (bleach is used only for thread messages/DMs). `app.py:~349` sets `X-XSS-Protection` (legacy, ineffective) but **no `Content-Security-Policy`**.
- **Evidence:** Creating a post with title `<img src=x onerror=alert(1)>`, text `<script>alert(2)</script>`, tag `<b>x</b>` and a resource `url: "javascript:alert(1)"` is accepted (201). `GET /posts/feed` returns all of it byte-for-byte. `feed.templates.js` has zero calls to `escapeHtml` (defined in `feed.utils.js:223`, unused by the templates). `post-view.js` does escape, proving the intended behaviour.
- **Problem:** Any student can run script in every other student's session viewing the feed.
- **Impact:** Account actions performed as the victim (the CSRF token cookie is JS-readable by design, so CSRF protection does not help), data exfiltration from authenticated API calls, worm-like propagation (post, react, comment as victim). The `access_token` cookie is HttpOnly, which prevents direct token theft but not authenticated requests from the page.
- **Reproduction:** Create post with the payload above as user A; open the feed as user B.
- **Recommended solution:** (1) Escape every user-controlled field at render time in `feed.templates.js` (reuse `escapeHtml`; build URLs through a helper that allows only `https:`/same-origin upload URLs). (2) Validate resource URLs server-side (scheme allow-list, expected hosts) — see F-13. (3) Add a `Content-Security-Policy` (start with `Report-Only`, `script-src 'self'` + required CDNs; this will require removing inline handlers if any). (4) Grep all other templates/JS that render post/comment fields (profile pages, search results, notifications, bookmarks UI) for the same pattern.
- **Implementation considerations:** Output-escaping fixes legacy stored data with no migration; server-side stripping would not. If any post is intended to carry rich text, that is a product decision (Q-01). CSP will likely surface existing inline scripts.
- **Verification:** Playwright test posting each payload and asserting no dialog/`onerror` fires on feed, post page, by-tag page, bookmarks; unit test for the template helper; CSP report-only violations reviewed before enforcing.

### F-02 — `delete_post` fails when the post has reports or "helpful"-marked comments
- **Severity:** High · **Category:** Data Integrity / Bug · **Evidence:** REPRODUCED (FK-on SQLite) (V20a, V20b)
- **Location:** `crud.py:delete_post` (:1463); `models.py` `PostReport` (FK `post_id` → `posts.id`, no ondelete, no relationship), `CommentHelpfulMark` (FK `comment_id`, not covered by `Comment` cascade, which only covers replies/likes).
- **Evidence:** With FK enforcement on, deleting a post that has a `PostReport` row, or a comment with a `CommentHelpfulMark`, returns HTTP 400 "Failed to delete post" (`IntegrityError: FOREIGN KEY constraint failed`) and the post remains. Existing tests don't catch it because SQLite doesn't enforce FKs by default. `PostEvent` has the same FK shape but is unused (see §5).
- **Problem:** Authors cannot delete posts that were ever reported or whose comments were marked helpful. Any user can therefore make another user's post undeletable by reporting it.
- **Impact:** Users cannot remove their own content (privacy/GDPR-style deletion requests, mistakes); moderation/report data semantics undefined.
- **Recommended solution:** Decide the retention policy (Q-02), then encode it: either `ON DELETE CASCADE` on `post_reports.post_id` and `comment_helpful_marks.comment_id` (+ relationships with `cascade`/`passive_deletes`), or move to soft-delete (`is_deleted`) for posts, keeping reports as moderation evidence.
- **Implementation considerations:** Needs an Alembic migration changing FKs (brief lock on those tables). If reports must outlive posts, store a snapshot or use soft-delete. Test on real Postgres.
- **Verification:** Integration test on Postgres (CI service container) deleting a post with reports, helpful marks, reactions, follows, bookmarks, thread; assert 200 and expected residual rows.

### F-03 — Deleting a post destroys the attached group thread and all its messages
- **Severity:** High · **Category:** Data Integrity (data loss) · **Evidence:** REPRODUCED (V20c)
- **Location:** `models.py` `Post.threads` relationship (`cascade="all, delete-orphan"`); `Thread.post_id` is nullable, indicating threads were designed to be able to exist without a post; `crud.py:delete_post`.
- **Evidence:** Post created with `thread_enabled`, another user joined and posted a message; author deleted the post → HTTP 200, thread row gone, 0 messages left.
- **Problem:** The author's decision to delete a post irreversibly deletes other members' conversation history.
- **Impact:** Silent data loss for third parties; no warning in the UI (not verified, but backend gives none).
- **Recommended solution:** Change to `ON DELETE SET NULL` on `threads.post_id` and drop `delete-orphan` from the relationship (keep the thread, mark origin "post deleted"), **or** block/confirm deletion when the thread has other members. Product decision Q-03.
- **Implementation considerations:** Migration for the FK; UI copy for threads whose origin post is gone; check code that assumes `thread.post` exists.
- **Verification:** Test: delete post with active thread → thread and messages remain, `post_id IS NULL`.

### F-04 — Reputation farming (likes milestone, solution, helpful)
- **Severity:** High · **Category:** Security (abuse) / Data Integrity · **Evidence:** REPRODUCED (V03, V04, V05)
- **Location:** `services/reputation_service.py:award_reputation` (no idempotency); milestone check `check_and_award_milestone` (called from `crud.py:react_to_post`) uses `positive_reactions_count == 10`; `comments.py:mark_solution/unmark_solution` (:117/:75), `mark_comment_helpful` (:299).
- **Evidence:** One liker toggling like/unlike at count 9→10 produced **3** `post_10_likes` awards. Three mark/unmark-solution cycles raised the helper's reputation to **45** (3 × 15) with 3 award rows. Three helpful mark/unmark cycles produced 3 award rows and 0 retained `CommentHelpfulMark` rows — the model docstring describes soft-delete (`is_active`) with "award on first creation only", but the route hard-deletes and re-awards.
- **Problem:** Reputation, badges and leaderboards can be inflated by any pair of cooperating accounts (or one account, for the like milestone). Concurrency can also make the counter skip `== 10` so the milestone is never awarded.
- **Impact:** Leaderboard/badge integrity; reputation likely gates privileges or recognition.
- **Recommended solution:** Make awards idempotent per `(user_id, action, related_type, related_id)`: check/insert a ledger row with a unique constraint and award only on insert. Use `>=` thresholds with a per-post "milestone awarded" ledger entry rather than `==`. Decide whether unmarking reverses points (Q-04). Implement the documented `is_active` behaviour for helpful marks or fix the docstring.
- **Implementation considerations:** Existing duplicate `ReputationHistory` rows must be de-duplicated (and possibly reputation recalculated) before adding a unique index; this is a data-correction decision (Q-04).
- **Verification:** The three reproduction tests inverted (second cycle awards 0); concurrent-award test (two threads) yields exactly one row.

### F-05 — "Per-user" rate limits are effectively per-IP
- **Severity:** High · **Category:** Reliability / Security · **Evidence:** REPRODUCED (V01 + debug run); root cause CODE EVIDENCE
- **Location:** `services/rate_limit_service.py:user_or_ip_key` (:77); decorator order in every posts route (`@limiter.limit(..., key_func=user_or_ip_key)` above `@token_required`); `ip_key` used on authenticated `PUBLIC_READ` routes (feed, by-type, by-status, my-posts, tags). `grep` finds no place that sets `g.current_user_id` before the limiter's key function runs.
- **Evidence:** User A made 70 requests to a `BURST_OK` endpoint (429s from ~request 62); user B's very first request from the same IP was **429**. (I observed the first 429 at request #62 rather than #61 — an off-by-one I did not investigate.)
- **Problem:** The key function runs before authentication, finds no user id and falls back to the IP, so all users behind one IP (campus NAT, a load balancer if proxy headers aren't trusted correctly) share one bucket. The service's own docstring warns against IP keys for exactly this reason.
- **Impact:** A single heavy client can lock classmates out of liking/viewing; the feed's per-card `POST /view` calls (F-28) make this likely. Conversely, per-user abuse limits don't exist.
- **Recommended solution:** Have the key function identify the user itself (decode the JWT from the same source `token_required` uses, no DB hit) and switch authenticated read routes from `ip_key` to `user_or_ip_key`.
- **Implementation considerations:** Small blast radius but touches every limited route; limits may need retuning once they're truly per-user.
- **Verification:** Test: user A exhausts the limit, user B (same IP) still gets 200; unauthenticated requests still limited by IP.

### F-06 — Trending (and score-ordered) feed pagination is broken
- **Severity:** High · **Category:** Bug · **Evidence:** REPRODUCED (V14)
- **Location:** `crud.py:get_feed` (:99+) — cursor is `posted_at < cursor` for every filter, while trending orders by score.
- **Evidence:** Posts p1 (oldest, 100 likes) … p5 (newest, 20 likes), limit 2: page 1 = `[p1, p2]`; page 2 (using returned cursor) = `[p1]` — a **duplicate**, and p3–p5 are never returned.
- **Problem:** Cursor field and sort key differ; ties on `posted_at` are also unhandled for all filters.
- **Impact:** Infinite scroll on trending shows repeats and silently hides most content.
- **Recommended solution:** Keyset pagination on the actual sort tuple: `(score, posted_at, id)` for trending, `(posted_at, id)` for recent/others; opaque composite cursor. If score is computed, compute it in SQL (or persist) so it can be compared in the `WHERE`.
- **Implementation considerations:** Frontend already treats the cursor as opaque (`feed.api.js`); it must keep not parsing it. Consider composite indexes `(posted_at DESC, id)`, `(post_type, posted_at)`, `(department, posted_at)` — only `posted_at` is indexed in `models.py`.
- **Verification:** Test paging through N posts with equal timestamps and mixed scores: union of pages == full set, no duplicates.

### F-07 — Threads created via a post are inconsistent with the standalone thread flow
- **Severity:** High · **Category:** Bug / Data Integrity · **Evidence:** REPRODUCED (V23)
- **Location:** `crud.py:create_post` thread block vs `routes/student/threads/crud.py:create_thread`.
- **Evidence:** Post created with `thread_enabled=true, max_members=-5`: thread stored with `max_members=-5`, **0** `ThreadMember` rows, `member_count=1`; the feed reports `is_thread_member=false` for the author; `reconcile_denormalized_counts()` flags a `Thread.member_count` drift. `create_thread` validates `max_members` (2–50), adds creator as member and awards `thread_created` reputation.
- **Problem:** Two code paths for the same entity with different rules.
- **Impact:** Authors see "join" on their own thread (UI behaviour inferred from `is_thread_member`), can exceed/violate capacity rules, reconciliation noise hides real drift.
- **Recommended solution:** Extract one `create_thread_for_post()` helper used by both routes (same validation, creator membership, count, reputation rules — Q-05 on whether reputation applies). Backfill missing creator memberships for existing post-created threads.
- **Implementation considerations:** Data migration to add `ThreadMember` rows (verify member_count afterwards). Consider unique `Thread.post_id` (Q-05) — the hydration service keeps only the last thread per post.
- **Verification:** Test post-with-thread → author is member, `member_count == actual`, invalid `max_members` → 400, reconciliation reports 0 drift.

### F-08 — A reply can reference a parent comment from a different post (lock bypass, wrong counts)
- **Severity:** Medium · **Category:** Data Integrity / Security · **Evidence:** REPRODUCED (V06)
- **Location:** `comments.py:create_comment` (:512) — `parent_id` is checked for existence only.
- **Evidence:** Attacker posts `{post_id: A, parent_id: <comment on B>}` where B `is_locked=True`: HTTP 201, reply is shown under post B's thread, `A.comments_count` incremented, B's lock never evaluated. (`is_locked` is currently never set anywhere in the code — see §5 — so the lock bypass is latent; the cross-post integrity break is real today.)
- **Recommended solution:** Require `parent.post_id == post_id`, parent not deleted, and evaluate lock/deleted state on the parent's post. Optionally enforce with a composite FK.
- **Verification:** Test returns 400 for mismatched parent; no row created.

### F-09 — Counters use non-atomic Python-side read-modify-write
- **Severity:** Medium · **Category:** Data Integrity / Scalability · **Evidence:** SQL shape REPRODUCED (V09); race itself not reproduced
- **Location:** `Post.positive_reactions_count`, `comments_count`, `views_count`, `Comment.likes_count/replies_count/helpful_count`, `User.total_posts`, `User.reputation` — in `crud.py`, `comments.py`, `reputation_service.py`.
- **Evidence:** The emitted statement is `UPDATE posts SET positive_reactions_count=? WHERE posts.id = ?` with a Python-computed value `(1, 1)` — not `col = col + 1`. Two workers reading 5 and each writing 6 lose one like. `services/bookmark_service.py:115` already does it correctly (its docstring: "`Post.bookmark_count += delta`, clamped at 0, one UPDATE" — a single atomic statement; I did not inspect the exact SQL it emits).
- **Problem/Impact:** Lost updates grow with traffic and with the number of workers; hot posts also hold row locks for the whole request (some routes do notifications/reputation before commit).
- **Recommended solution:** Atomic `UPDATE … SET col = col ± 1` (clamped at 0 on decrements), only after the insert/delete of the child row succeeded (use rowcount / `IntegrityError` handling); follow the bookmark service pattern. The weekly reconciliation then corrects rare residual drift rather than routine loss.
- **Verification:** Concurrency test (N threads liking the same post from distinct users on Postgres) ⇒ count == N.

### F-10 — `views_count` has three conflicting definitions and an ineffective dedupe constraint
- **Severity:** Medium · **Category:** Data Integrity / Product · **Evidence:** REPRODUCED (V02, V10)
- **Location:** `crud.py:get_post` (:1262, unconditional increment), `view_post` (:915), `get_post_metrics` (:940); `models.py:PostView` (`UniqueConstraint('user_id','post_id','viewed_at', name='unique_daily_view')`, :645); `reconciliation_service.py`.
- **Evidence:** Three `GET /posts/<id>` calls (including by the author) → `views_count=3`; after `reconcile_denormalized_counts()` → `0` (it resets the counter to the number of `PostView` rows). Two `PostView` rows for the same user/post with different microsecond timestamps insert fine: the "daily" unique constraint includes the full timestamp, so it enforces nothing; dedupe is a Python check-then-insert (racy), and the code dedupes for *all time*, so `daily_views` in metrics is really "first-time views per day".
- **Problem/Impact:** The number users see goes up on refresh and then drops weekly; feed views and page views are counted by different rules; author views are counted.
- **Recommended solution:** Pick one definition (Q-06). Suggested: unique `(user_id, post_id)` (or add a `view_date` column for true daily-unique), insert with `ON CONFLICT DO NOTHING` and increment only if a row was inserted; remove the increment from `GET /posts/<id>`; have `post-view.js` call `POST /view`; skip the author.
- **Implementation considerations:** Migration must dedupe existing `PostView` rows before adding the new unique constraint; recompute `views_count`.
- **Verification:** Repeated GET/POST leaves count at 1 per user; concurrent POST /view from same user → 1 row.

### F-11 — Like response contract mismatch; like is a stale-state-sensitive toggle
- **Severity:** Medium · **Category:** Bug / Product · **Evidence:** REPRODUCED (V26) + frontend CODE EVIDENCE
- **Location:** `crud.py:react_to_post` returns `{count, liked}`; `feed.events.js` (~L2148–2260) reads `response.data.reacted` and falls back to `!wasReacted`; it also sends `{reaction: ...}` which the backend ignores.
- **Problem:** The frontend never uses the server's authoritative state. If the DOM is stale (second tab/device, retry after timeout) the toggle inverts the server state while the UI shows the opposite. Concurrent duplicate requests also hit the unique constraint and surface as HTTP 400 (check-then-insert).
- **Recommended solution:** Short term: read `liked` (or return both fields). Better: idempotent `PUT /posts/<id>/like` / `DELETE`, exactly like the bookmark endpoints already do, returning authoritative `{liked, count}`.
- **Verification:** Test: two quick identical requests ⇒ final state deterministic, both 2xx; frontend test with stale DOM.

### F-12 — Error handling hides real failures (400 for server errors, swallowed exceptions, invalid return)
- **Severity:** Medium · **Category:** Reliability / Observability · **Evidence:** REPRODUCED (V24b, V37, V12b); `get_feed` CODE EVIDENCE
- **Location:** `routes/student/helpers.py:error_response` (status defaults to **400**); `crud.py` generic `except Exception` blocks; `comments.py:post_comments` (:691); `get_feed` (:99).
- **Evidence:** `title: 12345` → 400 "Failed to create post" (an `AttributeError` swallowed); `text_content: null` → 400; PATCH with body `null` → 400 "Failed to update post"; `GET /posts/999999/comments` raises `TypeError` because `return error_response("Post not found"), 404` returns a nested tuple (a 500 in production). `get_feed` catches `Exception` and returns an error with **no logging and no rollback**.
- **Problem/Impact:** Real server faults look like client errors, so 5xx alerts/dashboards stay green; some failures leave no log line; malformed input produces unhelpful messages.
- **Recommended solution:** Use `error_response(..., 500)` (or let a 500 handler return JSON) for unexpected exceptions; always `logger.error(exc_info=True)` + `db.session.rollback()`; fix the nested-tuple pattern (grep the feature for `error_response(...), `); add a small `get_json_object()` helper that returns 400 for non-object bodies.
- **Implementation considerations:** Check the frontend doesn't depend on 400 for retry/UX logic before changing codes.
- **Verification:** Tests asserting 400 for bad input, 404 for missing post, 500 (and a log record) for injected DB failure.

### F-13 — Insufficient input validation on create / edit / apply-refinement
- **Severity:** Medium · **Category:** Security / Data Integrity · **Evidence:** REPRODUCED (V22, V23, V24b, V36, V39)
- **Location:** `crud.py:create_post`, `edit_post`; `comments.py:create_comment/edit_comment`; `ai.py:apply_refinement` (:313).
- **Evidence & gaps:**
  - Resources accepted verbatim: `url: "javascript:alert(1)"` and an HTML-laden `filename` stored; no count/size/type limits; users can attach arbitrary external URLs.
  - Tags only checked to be a list (non-strings accepted; see F-16); not normalised (case/whitespace/length).
  - `edit_post` has no 200-char title limit (create enforces it): a 300-char title returns 200 (on Postgres a `String(200)` overflow would raise a DB error surfacing as 400).
  - `thread_title`, `thread_description`, `department`, `max_members` unvalidated on create.
  - `apply-refinement` bypasses all edit validation: `title: " "` ⇒ stored title `''` (HTTP 200); no length limits.
  - `edit_comment` has no 5000-char limit (create does).
- **Recommended solution:** One shared validation module (string types, trimmed lengths, tag normalisation and per-tag/ per-post limits, resource schema with scheme/host allow-list and count limit) used by create/edit/apply-refinement/comments. Concrete limits are product decisions (Q-07).
- **Verification:** Table-driven validation tests (valid, boundary, wrong type, null).

### F-14 — Mentions re-notify on every edit; no cap on mentions
- **Severity:** Medium · **Category:** Product / Abuse · **Evidence:** REPRODUCED (V18); cap CODE EVIDENCE
- **Location:** `post_service.py:detect_and_create_mentions` (:76); `crud.py:edit_post`, `comments.py:edit_comment`, `ai.py:apply_refinement` (each deletes old `Mention` rows and re-creates).
- **Evidence:** One mention notification on create; **3** after two edits. Mentions are unbounded per content (one query per mention).
- **Recommended solution:** Diff old vs new mention sets and notify only newly mentioned users; cap mentions per item (value: Q-07); batch the user lookup.
- **Verification:** Edit without changing mentions ⇒ no new notifications.

### F-15 — Comment lifecycle inconsistencies
- **Severity:** Medium · **Category:** Data Integrity / Bug · **Evidence:** REPRODUCED (V07, V28, V29, V27); others CODE EVIDENCE
- **Location:** `comments.py:delete_comment` (:472), `edit_comment` (:413), `like_comment` (:246), `post_comments` (:691).
- **Evidence:**
  - Delete is not idempotent: deleting the same comment twice → `comments_count` decremented twice (2 → 0 with one deleted comment).
  - Deleting the solution comment leaves `post.is_solved=True`, `comment.is_solution=True`.
  - Soft-deleting a top-level comment hides all its replies (listing only walks non-deleted tops) while they still count in `comments_count`; the code comment says structure is preserved for replies.
  - `replies_count` on the parent is not decremented when a reply is deleted; edits to deleted comments are allowed; a deleted comment's `resources` remain retrievable via `/comments/<id>/resources`.
  - Comment like → unlike → like sends a new notification each time (3 cycles → 3 notifications).
  - Replying to a comment notifies only the post author, not the parent's author (product gap, CODE EVIDENCE).
- **Recommended solution:** `if comment.is_deleted: return 200` (idempotent); on deleting a solution clear `is_solution` and un-solve (or require confirmation — Q-08); decrement `replies_count`; render deleted parents as "[deleted]" with their replies (what the code comment intends); reject edits to deleted comments; dedupe like notifications (unique per liker/comment); notify the parent comment author on reply (Q-08).
- **Verification:** One test per bullet.

### F-16 — Tag endpoints: poison-pill input, three implementations, full scans, one public
- **Severity:** Medium · **Category:** Reliability / Performance / Scalability · **Evidence:** REPRODUCED (V11); scan cost CODE EVIDENCE
- **Location:** `discovery.py:popular_tags` (:362, authenticated, uncached, in-Python scan of all posts' tags), `routes/student/search.py:699` (`/search/tags/popular`, **public**, loads whole `Post` rows), `services/post_service.py:popular_tags/_popular_tags_full` (:315/:277, cached — **never called**).
- **Evidence:** One post with `tags: [123]` (accepted on create) makes both live endpoints fail (`AttributeError: 'int' object has no attribute 'lower'`); they return 400 for everyone until that row is fixed.
- **Problem/Impact:** Any user can disable tag discovery site-wide; each request is O(all posts) in Python; the unauthenticated endpoint is a cheap resource-exhaustion vector (it is rate limited per IP, see F-05); the cache-protected version is dead code. With multiple workers an uncached scan multiplies load; a cache without single-flight would stampede on expiry.
- **Recommended solution:** Validate tags on write (F-13) and defensively skip non-strings on read; keep **one** implementation: aggregate in SQL (`jsonb_array_elements_text`) or a normalised `post_tags` table, cached in Redis with TTL (use the existing `cached()` helper) and a lock/jitter for stampede; make the public endpoint use the same cached result.
- **Implementation considerations:** A normalised table needs a backfill; SQL aggregation is the simplest first step. Clean up existing bad tag values with a one-off data fix.
- **Verification:** Test with a non-string tag in the table ⇒ endpoint still 200; query-count test.

### F-17 — `GET /posts/<id>/comments` is unbounded and N+1
- **Severity:** Medium · **Category:** Performance · **Evidence:** REPRODUCED (V38) 
- **Location:** `comments.py:post_comments` (:691).
- **Evidence:** 30 top-level comments ⇒ **94 SQL statements** for one request (per-comment user/like/helpful lookups; replies likewise). No pagination or limit.
- **Recommended solution:** Batch authors, likes, helpful marks and replies with `IN` queries (the feed's hydration service already shows the pattern), paginate top-level comments with a cursor, cap replies per comment with "load more". Frontend change needed for pagination.
- **Verification:** Query-count test ≤ constant; large-thread test.

### F-18 — `per_page` uncapped on listing endpoints
- **Severity:** Medium · **Category:** Performance / Abuse · **Evidence:** REPRODUCED (V13)
- **Location:** `crud.py:get_posts_by_type` (:446), `get_posts_by_status` (:711), `discovery.py:/posts/tags/<tag>`, `my-posts`.
- **Evidence:** `per_page=500` returned all 120 rows. `by-status` additionally runs several `COUNT(*)` queries per request on unindexed combinations.
- **Recommended solution:** Clamp `per_page` (e.g. `max_per_page`) and `page ≥ 1`; consider keyset pagination. (Note by-type/by-status have no frontend callers — Q-09.)

### F-19 — "Follow post" has no effect
- **Severity:** Medium · **Category:** Product · **Evidence:** CODE EVIDENCE
- **Location:** `crud.py:follow_post` (:1591); `PostFollow.notify_on_comment/notify_on_solution` — not read anywhere in non-model code; comment/solution flows notify only the post author.
- **Impact:** UI offers Follow; users never receive anything. Also check-then-insert race on follow → 400 on double-click.
- **Recommended solution:** Decide (Q-10): implement follower notifications (respecting the two flags) or remove the control/flags. If kept, make follow idempotent (`ON CONFLICT DO NOTHING`).

### F-20 — Enabling a thread through `edit_post` doesn't create the thread
- **Severity:** Medium · **Category:** Bug · **Evidence:** REPRODUCED (V15)
- **Location:** `crud.py:edit_post` (:1378).
- **Evidence:** `PATCH {thread_enabled: true}` → 200; `post.thread_enabled=True`, `post.threads.count()==0`.
- **Recommended solution:** Reuse the shared helper from F-07 (or reject enabling via edit). Decision Q-05.

### F-21 — Post deletion leaves orphaned files, dangling notifications, stale counters
- **Severity:** Medium · **Category:** Data Integrity · **Evidence:** REPRODUCED (V21, V32); Cloudinary CODE EVIDENCE
- **Location:** `crud.py:delete_post` (:1463); `post_service.py:extract_public_id` (defined/imported, **never called**).
- **Evidence:** After delete, `BookmarkFolder.bookmark_count` stays at 1 although the bookmark rows were cascaded away (reconciliation doesn't cover folders); the author's "new comment" notification still points at the deleted post; Cloudinary assets referenced in `resources` are never deleted; `total_posts` decrement is Python-side.
- **Recommended solution:** In one transaction decrement folder counters (grouped query, atomic UPDATE), delete/mark notifications with `related_type='post'` and the post's comment ids; collect Cloudinary public IDs and delete them *after commit* via a retryable background job (don't block the request); atomic `total_posts` decrement.
- **Verification:** Test asserting each of the above after delete; job idempotency test.

### F-22 — `apply-refinement` / AI endpoints
- **Severity:** Medium · **Category:** Bug / Security · **Evidence:** REPRODUCED (V39); remainder CODE EVIDENCE
- **Location:** `ai.py:apply_refinement` (:313), `ask_learnora_about_post` (:75).
- **Evidence:** See F-13 (blank title accepted); `original` content is computed and returned but never persisted, so there is no undo; `apply-refinement` doesn't require a prior `/refine` call, so it is simply a second, less-validated edit endpoint. `ask-learnora` accepts `GET` as well as `POST`, so a cross-site GET (cookie auth, no CSRF check on GET) could consume the victim's AI quota — UNVERIFIED RISK (depends on how auth cookies are sent cross-site; check `SameSite`).
- **Recommended solution:** Reuse edit validation, route through the same code path as `edit_post` (including mention diffing), restrict `ask-learnora` to `POST` unless a GET caller exists.

### F-23 — Inconsistent solved-state and options-menu behaviour
- **Severity:** Low · **Category:** Bug / Product · **Evidence:** REPRODUCED (V16, V17, V19)
- **Location:** `crud.py:get_options_menu` (:608), `mark_solved`/`unmark_solved` (:1536/:1564), `comments.py:mark_solution/unmark_solution`.
- **Evidence:** options-menu says `can_solve: true` for a *discussion* post while `mark-solved` rejects it (400); `author.connection` is `true` for a merely **pending** connection request (`get_post` filters accepted only); `unmark-solved` leaves `solved_at` set; two parallel mechanisms (`mark-solved` without a comment, `mark-solution` with a comment) have different clean-up semantics; `unmark_solved` loops over all comments in Python.
- **Recommended solution:** Single source of truth for permissions used by both options-menu and endpoints; filter `status='accepted'`; clear `solved_at`; single `UPDATE` for solution flags.

### F-24 — Reconciliation job: blind overwrite and whole-table loading
- **Severity:** Low (future scaling) · **Category:** Scalability / Data Integrity · **Evidence:** CODE EVIDENCE
- **Location:** `services/reconciliation_service.py` (reads all posts' stored values, computes actual counts by `GROUP BY`, then `UPDATE … SET col = :actual` without compare-and-set; one transaction for all fixes).
- **Impact:** A like landing between the aggregate and the update is overwritten; at scale the job holds many row locks in one transaction and loads the full post table into memory. Does not cover `Comment.*_count`, `BookmarkFolder.bookmark_count`, `User.total_posts`. It does run once cluster-wide (Redis distributed lock — per code comments; not tested).
- **Recommended solution:** Compare-and-set (`WHERE col = :stored`) or recompute inside a single `UPDATE … FROM (aggregate)`; batch by id range; extend coverage to the uncovered counters. Low priority once F-09 lands.

### F-25 — No idempotency for create post / comment
- **Severity:** Low · **Category:** Reliability · **Evidence:** REPRODUCED (V31)
- **Evidence:** Two identical `POST /posts/create` → two posts. The UI disables the submit button during the request (good), but a retry after a lost response, or two tabs, creates duplicates.
- **Recommended solution:** Accept an `Idempotency-Key` header stored briefly in Redis (SETNX + cached response), or a cheap server-side duplicate check (same author/title/body within a short window). Simplest reliable option: Redis idempotency key.

### F-26 — Reporting weaknesses
- **Severity:** Low · **Category:** Product / Abuse · **Evidence:** REPRODUCED (V35)
- **Evidence:** Authors can report their own post (200); no unique constraint on `(post_id, reported_by)`; after a report is dismissed the same user can re-report, creating multiple rows.
- **Recommended solution:** Reject self-reports; partial unique index on `(post_id, reported_by) WHERE status='pending'`; decide re-report policy (Q-02).

### F-27 — Dead code and unused data
- **Severity:** Low · **Category:** Maintainability · **Evidence:** CODE EVIDENCE (see §5 for the full classification)
- Orphaned frontend files (~19k lines) that are also publicly served as static assets; unused columns/model; dead service function; duplicated post-card builders (feed uses the hydration service; by-tag/by-type/by-status each hand-roll divergent shapes, e.g. `comments` vs `comments_preview`, both `bookmarks_count` and `bookmark_count`).

### F-28 — Frontend issues (minor)
- **Severity:** Low · **Category:** Bug / Performance · **Evidence:** CODE EVIDENCE
- `handleCreatePost` reloads page 1 but does not reset the stored `nextCursor`, so the next infinite-scroll fetch continues from a stale cursor (gap/duplicates).
- Sends `menber_ids` (typo) with create-post; the backend never reads it.
- An `IntersectionObserver` fires one `POST /view` per card seen — with a 60/min `BURST_OK` bucket (F-05) fast scrolling can hit 429s that are silently ignored; views are under-counted.
- `getPostQuickView` calls `GET /posts/<id>` (increments views, F-10) rather than the lighter `quick-view` endpoint.

### F-29 — Department filter with no department
- **Severity:** Low · **Category:** Bug · **Evidence:** REPRODUCED (V30)
- A user without a department gets exactly the posts with `department IS NULL` for `filter=department`. Decide the intended behaviour (Q-11).

### F-30 — Rate-limit storage falls back to in-memory; proxy-hop assumptions
- **Severity:** Low (future scaling / config) · **Category:** Scalability · **Evidence:** CODE EVIDENCE
- **Location:** `config.py:119,141,175` (`RATE_LIMIT_STORAGE_URI` defaults to `memory://` when neither it nor `REDIS_URL` is set); `app.py` `ProxyFix(x_proto=1, x_host=1)` (X-Forwarded-For hop count at its default).
- **Impact:** With N workers and no Redis, every limit is effectively N× larger and resets on restart. If more than one proxy sits in front (CDN + LB), `remote_addr` will be the proxy and all users share one IP bucket.
- **Recommended solution:** Fail fast in production if storage is `memory://`; set the correct hop count for the real topology (Q-12).

### F-31 — `update_user_activity` concurrency and date handling
- **Severity:** Low · **Category:** Reliability · **Evidence:** UNVERIFIED RISK
- **Location:** `post_service.py:update_user_activity` (:181): check-then-insert on the daily activity row plus Python-side increments, and `date.today()` (server local time) while the rest of the code uses UTC. If the table has a unique `(user_id, activity_date)` constraint, two concurrent first posts of the day would fail one request; I did not verify the constraint.

---

## 4. Horizontal Scalability Assessment

### 4.1 Current architecture and assumptions
Stateless Flask workers + PostgreSQL + Redis. I found **no instance-local business state** in the posts code: no module-level caches/locks/queues; the feed has no WebSocket dependency (WebSockets belong to the threads feature). The weekly reconciliation uses a Redis distributed lock (per `scheduler.py`/`app.py`; not tested here). Bookmarks are written with multi-worker safety in mind.

### 4.2 Immediate problems (also failing with one worker)
| Concern | Why it matters | Finding |
|---|---|---|
| Rate limiting keyed on IP although designed per-user | Shared throttling across users | F-05 |
| Trending cursor mismatch | Duplicates/skips regardless of instance count | F-06 |
| Weekly reconciliation resetting `views_count` | Counter regresses | F-10 |

### 4.3 Problems that appear with multiple instances/workers
1. **Lost counter updates (F-09).** Each worker reads the counter, adds one in Python and writes the absolute value. Cross-process there is no serialisation, so concurrent likes/comments/views on the same post lose increments; both the feed numbers and the reputation milestone (`== 10`) are affected.
2. **Check-then-insert races (F-11, F-19, F-15 likes, F-10 views).** Two instances processing the same user's double-click both pass the existence check; one then fails on the unique constraint (HTTP 400) or, where the unique constraint is ineffective (PostView), inserts a duplicate and double-counts.
3. **Award/notification duplication (F-04, F-14).** Same pattern for reputation and mentions; no DB-level uniqueness.
4. **Rate limiting storage (F-30).** `memory://` fallback multiplies limits by worker count.
5. **Tag endpoints (F-16).** Uncached scans scale with `workers × requests × posts`; a cache without single-flight would stampede on expiry across instances.
6. **Reconciliation (F-24)** blind overwrite races with live traffic on any instance.
7. **Crash recovery.** A worker dying mid-request is mostly safe (single transaction per request, rolled back), with exceptions: `check_and_award_badge` commits internally in the middle of `mark_solution`, so a failure afterwards leaves a partially applied solution (CODE EVIDENCE from my reading of that route); post deletion has no after-commit file cleanup so a crash simply leaks files.
8. **Streaming `refine` endpoint** holds a worker for the duration of the provider stream (capacity concern; depends on the worker model — UNVERIFIED).

### 4.4 Recommended changes (simplest reliable option each)
- Atomic SQL counter updates and `INSERT … ON CONFLICT DO NOTHING` (no new infrastructure).
- Unique constraints for idempotency (views, reputation ledger, pending reports, comment-like notifications).
- Fix limiter key + require Redis storage in production.
- One cached SQL tag aggregation (existing Redis).
- No distributed locks are justified for this feature beyond what the scheduler already has.

**Immediate vs future:** F-05, F-06, F-10 are current problems. F-09, F-11 become visible as soon as there is more than one worker or concurrent users on hot posts. F-16/F-24 are future scaling risks that become acute with data growth.

---

## 5. Data Usage and Cleanup Report

Classification: **1** Confirmed unused · **2** Potentially unused — requires verification · **3** Required indirectly — retain · **4** Redundant — can be consolidated.

| Resource | Current usage | Evidence | Classification | Recommendation |
|---|---|---|---|---|
| `Post.is_pinned` | Never written for posts (only thread-message pins exist) | grep for writes finds only thread messages | 2 | Confirm no external admin tooling/product plan; otherwise drop in a migration. |
| `Post.is_locked` | Never written; read by the comment-lock check | grep: no assignment anywhere | 2 (read path exists) | Decide: build moderation lock or remove both column and check. Retain until decided (F-08 depends on it). |
| `Post.dislikes_count` | Never written; read by analytics | grep | 2 | Analytics reads zeros; remove column and analytics reads, or implement. Needs migration. |
| `Post.helpful_reactions_count` | Only referenced in a reconciliation comment | grep | 2 | Confirm and drop. |
| `PostEvent` model/table | No references outside `models.py` | grep across py/js/md/yml | 1 (code); check prod rows first | Drop table via migration after confirming it is empty in production; it also carries an FK without cascade (F-02 shape). |
| `PostFollow.notify_on_comment`, `notify_on_solution` | Column defaults only; never read anywhere in non-model code | grep | 1 (flags) / table 3 | Table is used (follow state). Flags: implement notifications (F-19) or drop. |
| `Bookmark.last_accessed_at` | No references outside the model | grep | 2 | Verify then drop (adjacent feature). |
| `post_service.popular_tags` / `_popular_tags_full` | Defined, cached, never called | grep | 1 (function); intent useful | Make it the single implementation (F-16) or delete. |
| `post_service.extract_public_id` | Imported, never called | grep | 1 (dead) but intended for cleanup | Keep and use in F-21. |
| `PostView` rows | Used for dedupe & reconciliation; unique constraint ineffective | V10 | 3 | Retain; fix constraint (F-10). |
| `UniqueConstraint unique_daily_view` | Present, enforces nothing | V10 | 4/fix | Replace per F-10. |
| `Post.threads` cascade delete | Used implicitly on delete | V20c | 3 — but harmful | Change per F-03. |
| Feed `menber_ids` request field | Sent by frontend, never read | grep of `feed.events.js` and `create_post` | 1 | Remove from frontend. |
| `reaction` field in `/react` body | Sent, ignored; response `reaction_type` always `"like"` | code | 4 | Drop or implement multi-reaction deliberately. |
| `bookmarks_count` + `bookmark_count` in by-type response | Duplicate fields | code | 4 | Keep one (check consumers). |
| Post-card builders in by-tag / by-type / by-status | Duplicate the hydration service with different shapes | code | 4 | Consolidate onto `hydrate_post_cards`. |
| `GET /posts/by-type`, `/posts/by-status` | No frontend caller | grep of `static/js`, templates | 2 | Verify API consumers/mobile/openapi before removal. |
| `GET /posts/<id>/quick-view` | Used only by orphaned legacy frontend files; the live feed uses `GET /posts/<id>` | grep | 2 | Either switch the feed to it (F-28) or remove. |
| `static/js/post/{feed.html,feed.js,newfeed.html,resp.js}` | No references; publicly served under `/static` | grep for includes/`url_for`/`render_template` | 1 | Delete (git history keeps them). |
| `templates/post/{feed.html,mypost.html,test.html}` | No `render_template`/include references | grep | 1 | Delete. Note `/posts/my-posts` API is referenced by `shell_base.html`/`base.html` — verify before removing the endpoint. |
| `connection_status` variable in options-menu | Assigned `None`, never set | code | 1 | Remove. |

For each removal: columns/tables need an Alembic migration with a downgrade; take a backup or count rows in production first; code-only removals need no data strategy.

---

## 6. End-to-End Data Consistency Report

| Path | Mismatch | Example | Correction |
|---|---|---|---|
| Like toggle: UI ↔ API | Frontend reads `reacted`; API returns `liked` | V26 | Read `liked`, or make endpoint idempotent (F-11) |
| Options menu ↔ action endpoints | `can_solve` true for discussion; endpoint 400 | V16 | Shared permission function (F-23) |
| Options menu ↔ `get_post` | "connection" includes pending vs accepted-only | V17 | Filter `accepted` |
| Post creation ↔ thread model | Post-created thread lacks creator member; count says 1 | V23 | Shared creation helper (F-07) |
| Post `thread_enabled` ↔ `Thread` rows | Edit flips flag without creating a thread | V15 | F-20 |
| `views_count` ↔ `PostView` ↔ UI | Three definitions; weekly reset | V02/V10 | F-10 |
| `comments_count` ↔ visible comments | Replies of deleted parents counted but hidden; double-decrement on repeat delete | V07/V29 | F-15 |
| `is_solved` ↔ solution comment | Solution deleted, post still solved; `unmark-solved` leaves `solved_at` | V28/V19 | F-15/F-23 |
| `BookmarkFolder.bookmark_count` ↔ bookmarks | Stale after post delete | V21 | F-21 |
| Notifications ↔ posts | Point at deleted post | V32 | F-21 |
| Feed cursor ↔ trending order | Cursor field ≠ sort key | V14 | F-06 |
| Frontend create ↔ pagination state | Cursor not reset after create | code | F-28 |
| Frontend create payload ↔ API | `menber_ids` ignored | code | F-27/F-28 |
| Edit ↔ create validation | Edit lacks title max length; apply-refinement lacks all | V36/V39 | F-13 |
| Error status ↔ fault type | Server faults as 400 | V24b/V37 | F-12 |
| Documentation ↔ code | Model docstring says helpful marks soft-delete/award once; route hard-deletes/re-awards | V05 | F-04 |

---

## 7. Testing Gaps

Baseline: the 103 existing posts-related integration tests pass (`test_posts_crud_routes`, `_comments_routes`, `_discovery_routes`, `_comments_reputation_badges`, `_bookmarks_routes`, `_bookmarks_v2`). By grep, **no existing test references**: post deletion, `PostReport`, `CommentHelpfulMark`, concurrency (threads/pools), script/HTML payloads, the tag endpoints, or feed `next_cursor` paging (cursors appear only in bookmark tests; "trending" appears only in the search tests). The default SQLite harness doesn't enforce foreign keys, so FK defects (F-02) are invisible to it.

| # | Missing test | Behaviour to verify | Level |
|---|---|---|---|
| T-1 | Postgres CI job (service container) running the posts suite | FK enforcement, string lengths, JSONB, real locking | Infra / integration |
| T-2 | Delete post matrix | With reports, helpful marks, reactions, follows, bookmarks, thread, resources → 200 and expected residue; folder counters, notifications, file-cleanup job | Integration (Postgres) |
| T-3 | Thread survives post deletion | Per decision Q-03 | Integration |
| T-4 | XSS payload suite | No script execution on feed/post/by-tag/bookmarks; template escaping helper | E2E (Playwright) + unit |
| T-5 | Reputation idempotency | Repeat like/mark/unmark → single award; concurrent awards → one | Integration + concurrency |
| T-6 | Rate limiting per user | User B unaffected by A on same IP; unauth uses IP | Integration |
| T-7 | Keyset pagination | Stable, no dupes/skips for recent/trending/ties; opaque cursor round-trip | Integration |
| T-8 | Post-with-thread parity | Same validation and membership as `create_thread` | Integration |
| T-9 | Comment parent validation | Parent from other post / deleted parent → 400 | Integration |
| T-10 | Counter concurrency | N concurrent likes/comments/views → exact counts | Concurrency (Postgres) |
| T-11 | Idempotent endpoints | Double like/follow/view/create with same key → deterministic result | Integration |
| T-12 | Views semantics | GET doesn't increment; one row per user/post; author excluded; reconcile is a no-op on clean data | Integration |
| T-13 | Validation table tests | Types, lengths, null body, tags, resource URL schemes, mentions cap | Unit/integration |
| T-14 | Error mapping | 400 vs 404 vs 500, log emitted, rollback; no nested-tuple returns | Integration |
| T-15 | Comment lifecycle | Idempotent delete, solution deletion, deleted-parent rendering, edit-after-delete, notification dedupe | Integration |
| T-16 | Tag endpoints with bad data | Poison tag doesn't break; query count; cache hit/stampede | Integration |
| T-17 | Comments listing query budget | Constant number of queries; pagination | Integration |
| T-18 | Frontend contract test | Like response, pagination state reset after create, `liked` handling | JS unit/E2E |
| T-19 | Reconciliation | Compare-and-set under concurrent writes; coverage of added counters | Integration |
| T-20 | Failure/recovery | DB error mid-request → rollback and no partial counters; Redis down for rate limiter/cache | Integration |

Weak existing assertions to review: tests that check only status codes for create/delete without verifying counters, notifications or residual rows (not individually audited — UNVERIFIED).

---

## 8. Recommended Implementation Plan

Priority order follows your ranking: correctness/data loss → security → concurrency/reliability → scalability → consistency → performance → cleanup.

### M1 — Stop the bleeding (security + data loss)
- **Objective:** Remove the critical exploit and the destructive delete paths.
- **Issues:** F-01, F-02, F-03, F-21.
- **Likely files:** `static/js/feed/feed.templates.js` (+ `feed.utils.js`), `app.py` (CSP header), `crud.py:delete_post`, `models.py` (FK/cascade), new Alembic migration, a cleanup job module.
- **Implementation:** Escape all output; URL helper; CSP report-only; FK ondelete changes (reports, helpful marks) or soft-delete; thread `SET NULL`; delete cleanup (counters, notifications, deferred file deletion).
- **DB/infra:** Migration (FKs); Postgres test job.
- **Tests:** T-1, T-2, T-3, T-4.
- **Dependencies:** Decisions Q-01, Q-02, Q-03.
- **Risks:** CSP breaking inline scripts (hence report-only first); FK migration locks (small tables); behaviour change for thread owners.

### M2 — Abuse & authorisation integrity
- **Issues:** F-04, F-08, F-13 (validation), F-14, F-26.
- **Files:** `reputation_service.py`, `comments.py`, `crud.py`, `post_service.py`, new `validation` module, migration (unique ledger/index).
- **Implementation:** Idempotent reputation ledger; parent/post validation; shared validators; mention diffing and cap; report constraints.
- **Tests:** T-5, T-9, T-13, T-11.
- **Dependencies:** Q-04, Q-07.
- **Risks:** Existing duplicate reputation rows block the unique index → cleanup/recalculation step must be agreed first.

### M3 — Concurrency & reliability core
- **Issues:** F-09, F-11, F-10, F-12, F-15, F-19 (idempotent follow), F-25.
- **Files:** `crud.py`, `comments.py`, `feed.events.js`, `models.py` (`PostView` constraint), migration, `helpers.py`.
- **Implementation:** Atomic counters (bookmark-service pattern); idempotent like endpoints; views semantics; error-status mapping with logging; comment lifecycle fixes; idempotency key.
- **Tests:** T-10, T-11, T-12, T-14, T-15, T-20.
- **Dependencies:** Q-06, Q-08.
- **Risks:** Frontend relying on 400 responses; migration dedupe of `PostView`.

### M4 — Rate limiting & scaling readiness
- **Issues:** F-05, F-30, F-24.
- **Files:** `services/rate_limit_service.py`, route decorators, `config.py`, `reconciliation_service.py`.
- **Implementation:** Identity-aware key function; authenticated read routes off `ip_key`; require Redis storage in prod; compare-and-set reconciliation.
- **Tests:** T-6, T-19.
- **Dependencies:** Q-12.
- **Risks:** Re-tuning limits after they become truly per-user.

### M5 — Feed correctness & thread consistency
- **Issues:** F-06, F-07, F-20, F-29, F-28.
- **Files:** `crud.py:get_feed`, `feed.state/init/events.js`, shared thread helper, migration (indexes, optional unique `post_id`, membership backfill).
- **Tests:** T-7, T-8, T-18.
- **Dependencies:** Q-05, Q-11.
- **Risks:** Index creation on large `posts` table (use `CONCURRENTLY`).

### M6 — Performance & discovery
- **Issues:** F-16, F-17, F-18, F-22, F-23.
- **Implementation:** Single cached tag aggregation; batched/paginated comments; `per_page` caps; refinement through edit path; shared permission function.
- **Tests:** T-16, T-17, T-13.
- **Dependencies:** Q-09.

### M7 — Cleanup
- **Issues:** F-27 and §5 table.
- **Implementation:** Remove orphaned frontend files; drop unused columns/model after verification; consolidate card builders.
- **Risks:** Hidden consumers (mobile/API). Do after M1–M6 and after confirming usage.

---

## 9. Questions and Decisions Required

| ID | Question | Why it matters | Options |
|---|---|---|---|
| Q-01 | Is any rich text/HTML intended in posts/comments? | Determines escape-only vs sanitise-allowlist for F-01 | (a) plain text only, escape on output (recommended); (b) allow limited Markdown rendered through a sanitiser |
| Q-02 | Should reports survive post deletion? Re-report policy? | Drives FK/soft-delete design (F-02, F-26) | (a) cascade-delete reports; (b) soft-delete posts, keep evidence; (c) snapshot reports |
| Q-03 | When a post with an active thread is deleted: keep thread, block deletion, or warn? | Irreversible data loss for other users (F-03) | (a) keep thread, `post_id=NULL` (recommended); (b) block while others are members; (c) delete with explicit confirmation |
| Q-04 | Should unmarking solution/helpful reverse reputation? How to treat existing duplicate awards? | Needed before a unique ledger (F-04) | (a) never revoke, award once (simplest); (b) revoke on unmark; plus (i) leave history, (ii) recompute reputation from de-duplicated ledger |
| Q-05 | Should post-created threads follow all `create_thread` rules (incl. `thread_created` reputation)? Allow multiple threads per post? Can `edit` enable a thread? | F-07/F-20 | Unify fully (recommended) / keep reputation only on standalone; unique `post_id` yes/no; edit-enable creates thread or is rejected |
| Q-06 | What should `views_count` mean? | F-10 | Unique viewers ever / unique viewers per day / total page loads (then drop dedupe) |
| Q-07 | Validation limits: body length, tag count/length, resources per post, allowed resource hosts/types, max mentions | F-13/F-14 | Propose: title 5–200, tags ≤5 × ≤30 chars lowercase, resources ≤10 from own upload/Cloudinary hosts only, mentions ≤10 — confirm or adjust |
| Q-08 | Deleting a solution comment: auto-unsolve? Notify parent comment author on reply? | F-15 | Auto-unsolve (recommended) vs keep solved; notify yes/no |
| Q-09 | Are `/posts/by-type`, `/posts/by-status`, `/posts/<id>/quick-view` used by any client outside this repo (mobile, API users)? | Remove vs fix | Provide usage logs / confirm none |
| Q-10 | Should "Follow post" notify followers, or should the feature be removed? | F-19 | Implement (respect the two flags) / remove control and flags |
| Q-11 | Intended `filter=department` behaviour when the user has no department | F-29 | Empty list / 400 with message / all posts |
| Q-12 | Production topology: number of workers, proxies/CDN in front, is `RATE_LIMIT_STORAGE_URI`/Redis set? | F-05/F-30 | Confirm so hop count and storage can be set correctly |
| Q-13 | Are `is_pinned`, `is_locked`, `dislikes_count` planned features or dead? Does any admin tooling outside this repo write them? | §5 cleanup | Keep (implement) / drop |
| Q-14 | Can we add a Postgres service container to CI? | Several defects only reproduce with real FK/locking | Yes (recommended) / staging-only checks |

---

## 10. Final Recommendation

**Must fix before production:** F-01 (XSS), F-02 and F-03 (delete safety), F-04 (reputation abuse), F-05 (rate-limit identity), F-06 (trending pagination), F-07 (thread consistency), plus F-12's logging/status mapping so failures are observable, and a Postgres CI job (T-1) so these classes of bugs stop being invisible.

**Fix soon:** F-08–F-11, F-13–F-22 (counters, views, validation, comments lifecycle, tag endpoints, comments query cost, follow semantics, deletion clean-up).

**Can be postponed:** F-23–F-26, F-28–F-31 (consistency polish, reconciliation hardening, idempotency keys, config hardening) — but F-30's "require Redis in production" is a one-line safeguard worth doing with M4.

**Should be removed (after verification — §5):** orphaned frontend files; `PostEvent`; dead tag service or the duplicate live implementations; unused columns (`is_pinned`, `dislikes_count`, `helpful_reactions_count`, `last_accessed_at`) pending Q-13; `menber_ids`; duplicate response fields.

**Requires your approval/clarification:** Q-01 – Q-14 above; most urgent are Q-01, Q-02, Q-03, Q-04.

**Recommended order:** M1 → M2 → M3 → M4 → M5 → M6 → M7 (M4 can run in parallel with M3 since it touches different files).

---

## Appendix A — Verification test results

Executed with the repo's own fixtures (SQLite in-memory, fakeredis). **38 of the 39 tests passed as written (problem reproduced). The one failure, `V24` (a combined test), was a harness artefact — its second request returned 401 — and its behaviour is covered by the isolated `V24b`, which passes.** Key evidence values:

| ID | Result |
|---|---|
| V01 | After user A exhausted the limit, user B (same IP) → 429 |
| V02 | `views_count` 3 after three GETs; 0 after reconciliation |
| V03 | 3 `post_10_likes` awards from one liker |
| V04 | Helper reputation 45 after 3 mark/unmark-solution cycles |
| V05 | 3 helpful awards, 0 retained helpful-mark rows |
| V06 | Reply with foreign parent → 201, shown under locked post |
| V07 | Double delete → `comments_count` 0 (should be 1) |
| V09 | `UPDATE posts SET positive_reactions_count=? …` (Python-side value) |
| V10 | Two `PostView` rows for same user/post accepted |
| V11 | `/posts/tags` and `/search/tags/popular` fail after one tag `[123]` |
| V12 | Raw `<img onerror>` / `<script>` returned by feed |
| V13 | `per_page=500` returned 120 rows |
| V14 | Page 1 `[p1,p2]`, page 2 `[p1]` |
| V15 | `thread_enabled=True`, 0 threads |
| V16/V17/V19 | `can_solve` true/400; pending ⇒ `connection` true; `solved_at` retained |
| V18 | 1 → 3 mention notifications after 2 edits |
| V20a/b | Delete → FK violation (FK-on SQLite), post remains |
| V20c | Thread and messages deleted with post |
| V21/V32 | Folder count stays 1; notification still points at deleted post |
| V22/V36/V39 | `javascript:` URL stored; 300-char title accepted on edit; blank title accepted by apply-refinement |
| V23 | `max_members=-5`, 0 members, `member_count=1`, reconciliation drift |
| V24b/V37 | 400 "Failed to create/update post" for internal exceptions |
| V12b | `TypeError` on missing post's comments |
| V26 | Response `{count, liked}` (no `reacted`) |
| V27 | 3 notifications for 3 like/unlike cycles |
| V28/V29 | Post stays solved after solution deleted; replies hidden but counted |
| V30 | Department feed for user with no department returns the NULL-department post |
| V31 | Two identical creates → two posts |
| V35 | Self-report 200; re-report after dismissal creates a 2nd row |
| V38 | 94 SQL statements for 30 comments |

Scripts: `audit_verification_tests.py` (run from the repo root with `python -m pytest -p tests.integration.conftest -c pytest.ini --rootdir . <path> -s`). They are not part of the repository and were not added to it, per the audit rules.

*End of report. No implementation was performed.*
