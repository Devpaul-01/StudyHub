# StudyHub: remediation report

All work is on `eng/production-readiness`, pushed. `main` was not changed and nothing was deployed.
Every item below is covered by the final test run in the readiness report.

| ID | Root cause | Fix | Regression test | Commit | State |
|---|---|---|---|---|---|
| F-01 | Analytics audit work landed on `main` after the React branch forked | Merged `main` into the working branch; kept the removed static files removed; added an Alembic merge revision; updated the React page for the new response fields and the export cap | `main`'s analytics tests, `progress.test.tsx` | `6af6a88`, `4509bf2` | Verified |
| F-02 | Early migrations assume tables that a script created | `flask init-db`: builds from the models, stamps the head, seeds badges; refuses a non-empty database | `test_init_db_command.py` | `557a8ca` | Verified for new installs (history itself: O-3) |
| F-03 | `DB_SSLMODE` defaults to `require`; the CI database has no TLS | Browser-test config sets `disable` unless told otherwise; CI also runs on working branches | The GitHub run itself | `f5d233b`, `26812ff` | Verified on GitHub |
| F-04 | Route code assumed well-formed input | One request guard (non-object JSON and NUL rejected, paging clamped) and type checks | `test_request_guard.py` | `1446cc3` | Verified; one unrelated 500 left (O-2) |
| F-05 | Homework stored client values unchecked | Reused the post attachment validator | `test_homework_resource_validation.py` | `ca3904f` | Verified |
| F-06 | A global 16 MB cap fired first and a catch-all turned it into 500 | Per-route limit and a JSON 413 | `test_upload_size_limits.py` | `37baf34`, `22e5f59` | Verified |
| F-07 | The app shell moved focus on every URL change, and a new chat was not loaded before moving to its URL, which disabled the composer | Leave focus in a field being typed in; load the conversation first | `layouts.test.tsx`, `learnora.test.tsx` | `bc32f86`, `bee9529` | Verified (chat tests repeated five times, no flakes) |
| F-08 | The signal handler only set a flag; the server loop never read it | Handler exits | `test_start_all_signals.py`, manual SIGTERM (exit in 2 s) | `88aba8b` | Verified |
| F-09 | Lazy loading inside loops | Eager loading | `test_list_query_counts.py` | `903a2d5` | Verified: 22 to 23 queries down to 11 or fewer |
| F-10 | Abandoned library | `pypdf` | `test_pdf_extraction.py` | `3229962` | Verified |
| F-11 | SQLite-only PRAGMA and a test relying on SQLite session behaviour | Made portable; full integration suite also runs on PostgreSQL in CI | The two files | `c26a1ab`, `9264f27` | Verified |
| F-12 | `fileConfig` disables existing loggers by default | Turned that off | Existing log tests | `bd70a4e` | Verified |
| F-13 | A background title thread shared the single in-memory SQLite connection | Stubbed the thread in those tests | 40 repeats, no failures | `03db2a8` | Verified |

Also: non-breaking `npm audit` fixes (`06f6977`).

## Unfixed and why

| Item | Reason |
|---|---|
| O-1 production server | Changes how production runs the worker and scheduler; your decision |
| O-2 visit counter | Removing or adding it is a product choice |
| O-3 migration history | Rewriting history risks the existing production database |
| O-4 Supabase security | Needs access to your production project; not touched |
| O-5, O-6 advisories | No compatible fix |
| O-7 to O-12 | Product gaps or low value |
