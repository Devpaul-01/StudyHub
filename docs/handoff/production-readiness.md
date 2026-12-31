# Production readiness: status on 31 Dec 2026

Branch: `feat/studyhub-react-shared-foundation`.

## Done
- Vanilla JS frontend removed; admin panel rebuilt in React.
- Fixed: background jobs never ran (Redis text decoding, and signal timeouts in
  `start-all.py`); staff could not sign in; staff landed on the student feed and
  were ranked with students; toasts covered the send button.
- End-to-end tests added in `frontend/e2e/writes-*.spec.ts`.

## Last test results
- Backend unit: 947 passed.
- Integration: 1872 passed, 63 skipped (run in three parts; the one file with
  failures was fixed and rerun on its own).
- Browser, `writes-*` specs run together: 23 passed.
- Browser, other specs: passed earlier, **not rerun** since `scripts/seed_e2e.py`
  and the leaderboard filter changed. Rerun these first.

## To do
1. Run the whole Playwright suite in one go (see `frontend/e2e/README.md`).
2. Add this branch to `.github/workflows/unit-tests.yml` and
   `integration-tests.yml` (the token used could not edit workflows).
3. Before deploying: inspect old jobs in the `sh:1:rq:*` Redis queues (they could
   send stale emails), and test migration `d4e8a1c7f203` on a PostgreSQL backup.
4. On staging, check Google sign-in and real email, push, file storage and AI.
5. UI pass on desktop and dark mode (only phone-sized screens were reviewed).
6. Decide whether staff should use student features (currently refused).
7. Help requests only notify connections whose study subjects match; check what
   the sender is told when nobody matches.

## Commit rules
Small commits, author `Devpaul-01 <oluwaseyiogunsola90@gmail.com>`, no co-author
trailers.

## Test-writing gotchas
Specs share one seeded database: students may create three threads a week, sign
out last, and restore any setting a test changes.
