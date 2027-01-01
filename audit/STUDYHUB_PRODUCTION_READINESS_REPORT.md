# StudyHub: production readiness

Date: 1 January 2027. Branch: `eng/production-readiness`, code at `26812ff`.

## Recommendation

**Ready to deploy to a staging environment. Not yet ready for production.**

Clear these first:

1. **Check Supabase row level security** (O-4).
2. **Decide the production server** (O-1).
3. **Rehearse the migrations on a copy of the production database**, including `d4e8a1c7f203`,
   `e8c4f1a6b3d7` and the merge revision `030f4a411616`.
4. **Run staging checks** for email, Google sign-in, file storage, AI, push and websockets through the
   Vercel and Railway split.

## Test results

| Check | Result |
|---|---|
| Backend unit | 955 passed |
| Integration, PostgreSQL | 2011 passed, 2 skipped |
| Integration, SQLite | 1946 passed, 66 skipped, 1 intermittent failure, then fixed (`03db2a8`) |
| Web unit tests | 624 passed |
| Web typecheck, lint, build | Passed |
| Browser tests, local and GitHub Actions | 83 passed |
| GitHub Actions: Tests, Unit Tests, Frontend tests | All succeeded at `26812ff` |
| Layering check | Passed |
| Hostile-input probe, rerun after the merge | One route returns 500 (`/api/track-visit`, O-2) |
| Model and migration drift | Only the two expression indexes on `connections`, which autogenerate cannot compare |

## Architecture

As in the inventory; no structural change. Added: `flask init-db`, a request guard, and a second CI job
on PostgreSQL. `main`'s analytics backend is now part of the branch.

## Performance

Query counts on seeded and bulk data: four endpoints went from 22 to 23 queries to 11 or fewer. Local
response times for the measured endpoints were around 20 ms or less before and after, so no speed gain is
claimed. No load test was run, so capacity is unknown. With one web process and in-process jobs, plan for
a single instance until measured.

## Security

No cross-user data access was found by the probe. Open: Supabase policies (O-4) and two Python advisories
(O-5). See the audit for the limits of this review.

## Deployment steps and rollback

1. Back up the database.
2. Inspect the old `sh:1:rq:*` Redis queues; stale jobs could send old emails.
3. Set the environment variables listed in `STUDYHUB_ENVIRONMENT_AND_DEPLOYMENT.md`.
4. Existing database: `flask db upgrade`. New database: `flask init-db`.
5. Deploy the API, then the web app.
6. Check `/health`, sign in, post, send a message, ask Learnora.

Rollback: redeploy the previous release. The new analytics migration changes only indexes and has a
downgrade. Restore the backup if a data migration misbehaves.

## Merging

The branch contains `main` as of `f726a53`, so it should merge into `main` without the conflicts the React
branch had. Review the merge commit `6af6a88` first. Nothing has been merged into `main`.
