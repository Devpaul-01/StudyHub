# End-to-end tests

A real browser against the real backend on PostgreSQL and Redis, served through the Vite dev server.
The two outside services are replaced by local stand-ins (`support/fake-services.mjs`): the LLM gateway,
so Learnora streams without a model, and Cloudinary, so uploads work without an account.

## Run

You need PostgreSQL and Redis running, a Python environment with `requirements.txt` installed, and a
database whose name contains `e2e`. **The database is wiped on every run.**

```bash
createdb studyhub_e2e
cd frontend
npm ci
npx playwright install chromium
npm run e2e
```

`npm run e2e` starts the fake services (port 4010), resets and seeds the database, starts the backend
(5001) and the dev server (5173). Stop anything already on those ports first: outside CI, Playwright
reuses a server that is already listening, including one with different settings.

| Variable | Default | Purpose |
|---|---|---|
| `E2E_DATABASE_URL` | `postgresql://postgres:postgres@localhost:5432/studyhub_e2e` | Database to reset |
| `E2E_REDIS_URL` | `redis://localhost:6379/5` | Redis to use |
| `E2E_PYTHON` | `python3` | Interpreter with the backend installed |
| `E2E_DEBUG` | unset | Set to print server logs |
| `PW_CHROMIUM_PATH` | unset | Use this Chromium instead of Playwright's download |

Run one file or test with `npm run e2e -- e2e/homework.spec.ts -g "two students"`, and open the last
report with `npm run e2e:report`.

## Data

`scripts/seed_e2e.py` creates `alice_codes`, `bob_math` (connected to Alice) and `carol_chem` (connected
to nobody); the password is in `support/users.ts`. Tests run one at a time and share this database, so a
test should create uniquely named data, and undo changes to people other specs rely on.

## Layout checks

`layout.spec.ts` opens the Growth & AI screens at 390 px in light and dark and fails on sideways scroll,
cut-off table columns, an off-screen selected tab, low-contrast code blocks, a gap under full-screen pages
or a script error. It attaches a screenshot of each screen to the report. It does not judge how a screen
looks, so look at the screenshots after changing layout.
