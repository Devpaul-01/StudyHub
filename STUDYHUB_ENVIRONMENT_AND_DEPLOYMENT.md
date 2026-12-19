# StudyHub environment and deployment

How the React frontend (Vercel) and the Flask backend (Railway) are configured, deployed and operated. It reflects the code on `feat/studyhub-react-shared-foundation`. Items marked **Unverified** could not be tested without real Vercel and Railway deployments; the checklist in [section 9](#9-first-deploy-verification-checklist) exists to close them.

Related: [`STUDYHUB_SHARED_FOUNDATION.md`](STUDYHUB_SHARED_FOUNDATION.md) (why the auth design looks like this), [`STUDYHUB_PARALLEL_IMPLEMENTATION_PLAN.md`](STUDYHUB_PARALLEL_IMPLEMENTATION_PLAN.md).

---

## 1. Topology

```
                      https://<app>.vercel.app
Browser ───────────────────────────────────────────┐
   │  static assets, SPA                           │
   │                                               ▼
   │  /api/*  (same origin, first-party cookies)  Vercel ── rewrite ──▶ https://<api>.up.railway.app/*
   │                                                                      (header x-forwarded-prefix: /api)
   │
   └─ direct, cross-site, bearer stream token ───────────────────────────▶ https://<api>.up.railway.app
        Socket.IO · SSE streams · file uploads

Railway project
  ├─ api        Flask + Flask-SocketIO   (python start-all.py: web + RQ worker thread + scheduler)
  ├─ postgres   application database
  └─ redis      rate-limit store, Socket.IO message queue, RQ job queue
```

Everything the browser does with ordinary JSON goes through `/api`. Only the three traffic types that cannot pass the Vercel proxy go straight to Railway, authenticated by a 5-minute stream token instead of cookies. The reasons and the full security model are in the foundation document, section 3.

---

## 2. Environment variables

### 2.1 Rules

- **Frontend variables prefixed `VITE_` are public.** Vite copies them into the JavaScript bundle. Never put a key, token or password in one.
- Secrets exist only on Railway (and in Vercel only if you add server-side functions, which this project does not use).
- `API_ORIGIN` on Vercel is **not** prefixed `VITE_`, so it is not bundled. It is read at build time by `vercel.ts` to produce the rewrite and the CSP.
- Local and production use the **same code** and differ only in these values.

### 2.2 Vercel (frontend project)

Set in *Project → Settings → Environment Variables*, for Production (and Preview if you want previews to work).

| Variable | Required | Example | Purpose |
|---|---|---|---|
| `API_ORIGIN` | **Yes.** The build fails without it on Vercel | `https://studyhub-api.up.railway.app` | Origin the `/api/*` rewrite forwards to; also added to the CSP `connect-src` (https and wss). No trailing slash, no path. |
| `VITE_DIRECT_API_ORIGIN` | **Yes** for realtime, streams and uploads | `https://studyhub-api.up.railway.app` | Where the browser connects directly for Socket.IO, SSE and uploads. Normally identical to `API_ORIGIN`. Public. |
| `VITE_API_BASE_PATH` | No | `/api` (default) | Prefix of the proxy. Change only together with the rewrite in `vercel.ts`. |
| `VITE_FIREBASE_API_KEY`, `VITE_FIREBASE_PROJECT_ID`, `VITE_FIREBASE_MESSAGING_SENDER_ID`, `VITE_FIREBASE_APP_ID`, `VITE_FIREBASE_VAPID_KEY` | No (push only) | from Firebase console | Firebase **web** config for push notifications. Public by design. All five are needed together, with the same values as the backend's `FIREBASE_*` variables; if any is missing the push opt-in is hidden. `VITE_FIREBASE_AUTH_DOMAIN` and `VITE_FIREBASE_STORAGE_BUCKET` are optional. |

Build settings: *Root Directory* `frontend`; *Framework preset* Vite (auto-detected); *Install* `npm ci`; *Build* `npm run build`; *Output* `dist`; Node 22.x (the project requires ≥ 22.22).

If `VITE_DIRECT_API_ORIGIN` is left empty in production, uploads, streams and the socket will try `/api` and fail on the proxy limits. The app shows the connection as offline instead of crashing.

### 2.3 Local development (`frontend/.env.local`, git-ignored)

| Variable | Default | Purpose |
|---|---|---|
| `DEV_API_TARGET` | `http://localhost:5001` | Where Vite proxies `/api` (including WebSockets). |
| `VITE_API_BASE_PATH` | `/api` | Same as production. |
| `VITE_DIRECT_API_ORIGIN` | *(empty)* | Empty means direct-style calls use the dev proxy: no CORS and no cross-site behaviour locally. |

### 2.4 Railway (backend), all secret or private unless noted

Read from `config.py`, `extensions.py`, `app.py` and `services/`.

**Required in production (the app refuses to start without them):**

| Variable | Notes |
|---|---|
| `SECRET_KEY` | Signs the JWTs (access, refresh, stream) and Flask sessions. Long random value. **Rotating it signs every user out.** |
| `DATABASE_NEW_URL` | PostgreSQL URL. (The name is historical; `postgres://` is rewritten to `postgresql://`.) Use Railway's private-network URL when the database is a Railway service. |
| `FLASK_ENV` | `production` (the default). The production config enforces the rules below. |
| `PUBLIC_BASE_URL` | **The Vercel origin**, `https://<app>.vercel.app` (https only). Used for every link placed in emails (verify, reset). Not derived from request headers. |
| `CORS_ALLOWED_ORIGINS` | Comma-separated exact origins: `https://<app>.vercel.app`. `*` is refused in production. Used for HTTP CORS **and** for the Socket.IO origin check. See [section 4](#4-cors-requirements). |
| `REDIS_URL` | Redis for the Socket.IO queue and RQ. |
| `RATE_LIMIT_STORAGE_URI` | Must not be `memory://` in production. Use the Redis URL (`redis://…`). |
| `SESSION_COOKIE_SECURE` | `true`. Auth cookies are `Secure`. |

**Strongly recommended:**

| Variable | Notes |
|---|---|
| `TRUSTED_PROXY_COUNT` | Number of proxies that append to `X-Forwarded-For`. See [section 7.2](#72-client-ip-and-rate-limits). |
| `SENTRY_DSN`, `SENTRY_RELEASE` | Error tracking (optional, off when unset). |
| `RATE_LIMIT_ENABLED` | `true` (default). Never disable in production. |
| `CSP_ENFORCE_SCRIPT_SRC` | Backend-rendered pages only (admin, legacy pages). The SPA's CSP is set by Vercel. |

**Feature configuration (set the ones you use):**

| Group | Variables |
|---|---|
| Mail (required for registration, verification and reset to work) | `MAIL_SERVER`, `MAIL_PORT`, `MAIL_USERNAME`, `MAIL_PASSWORD`, `MAIL_DEFAULT_SENDER`, plus any `MAIL_USE_*` flags read in `config.py`. Needed by **the worker** too, because mail is sent from queued jobs. |
| Google sign-in | `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` (see [section 6](#6-google-sign-in)) |
| File storage | `SUPABASE_URL`, `SERVICE_ROLE_KEY` (`services/storage.py`) and the `CLOUDINARY_*` variables read by the upload services. The service-role key is highly privileged: backend only. |
| AI (Learnora and post tools) | `LLM_GATEWAY_API_KEY` and the related gateway settings in `services/` |
| Push notifications | `FIREBASE_CREDENTIALS_PATH` (a service-account file on the server) |
| Learnora bot identity | `LEARNORA_BOT_USER_ID` |
| Process behaviour | `SCHEDULER_ENABLED` (`true` for the combined process; `false` on any standalone worker), `SEED_BADGES_ON_STARTUP`, `PLATFORM_LAUNCH_DATE`, `UPLOAD_FOLDER` |
| Railway-provided | `PORT` (the app must listen on it; `start-all.py` does) |

The production configuration also validates at start-up: https `PUBLIC_BASE_URL`, non-wildcard CORS, a non-memory rate-limit store and secure cookies. A misconfiguration is a crash with a clear message, not a silent insecure start.

### 2.5 Values that must agree

| Value A | Value B | Why |
|---|---|---|
| Vercel `API_ORIGIN` | Railway public domain | Rewrite target |
| Vercel `VITE_DIRECT_API_ORIGIN` | Railway public domain | Direct calls |
| Railway `PUBLIC_BASE_URL` | Vercel production origin | Email links land on the SPA |
| Railway `CORS_ALLOWED_ORIGINS` | Vercel origin(s) the browser really uses | Direct calls and socket handshake |
| Google console redirect URI | `https://<vercel origin>/api/google/callback` | OAuth callback through the proxy |

---

## 3. Auth configuration in one place

| Setting | Value | Where it comes from |
|---|---|---|
| `access_token` cookie | HttpOnly, Secure, SameSite=Lax, 30 min | backend (`ACCESS_TOKEN_MAX_AGE`) |
| `refresh_token` cookie | HttpOnly, Secure, SameSite=Lax, 7 days, rotated on use | backend |
| `csrf_token` cookie | Readable by JS, Secure, SameSite=Lax, 7 days | backend; the client echoes it in `X-CSRF-Token` |
| Stream token | JWT, `scope: stream`, 5 min, bearer header or socket `auth.token`, endpoint allow-list | `POST /student/auth/stream-token` |
| Cookie domain | none (host-only) | The cookie belongs to whichever origin the response came through, which is the Vercel origin for proxied calls |
| `SameSite=None` | **not used** anywhere | Not reliable across browsers (Safari blocks it, Chrome restricts it) |

Consequence: to use a custom domain later (for example `app.example.com` plus `api.example.com`), nothing in the design has to change; the proxy keeps working and you may optionally switch direct calls to a first-party subdomain.

---

## 4. CORS requirements

Only the **direct** calls are cross-origin. They carry an `Authorization` header (so the browser sends a preflight) and no cookies.

| Request | Origin → target | Needs |
|---|---|---|
| `POST /student/auth/stream-token` | none (proxied, same-origin) | nothing |
| Socket.IO `/socket.io/` (polling, then WebSocket upgrade) | Vercel origin → Railway | The Vercel origin in `CORS_ALLOWED_ORIGINS` (Engine.IO checks the `Origin` header against the same list; a mismatch returns HTTP 400 on the handshake) |
| SSE (`fetch` with `Authorization`) | Vercel origin → Railway | Preflight answered: the allowed origin is echoed and Flask-CORS reflects the requested headers (`Authorization`, `Content-Type`, `Idempotency-Key`, …). Already configured in `app.py`; preflight cached 600 s |
| Uploads (XHR with `Authorization`) | Vercel origin → Railway | same |

Checklist: the value is an **exact origin** (scheme + host, no trailing slash, no path); list every origin you actually use (production, a staging domain; preview deployments only if you test direct traffic on them); do not use `*`.

---

## 5. Build, start and health

### 5.1 Frontend (Vercel)

- `vercel.ts` (routes format) does four things: proxies `/api/(.*)` to `$API_ORIGIN/$1` with `Cache-Control: no-store` and `x-forwarded-prefix: /api`; sends every other path to `/index.html` (SPA routing) after static files; sets the security headers; marks `/assets/*` immutable.
- Security headers: a strict CSP (`default-src 'self'`; `script-src 'self'`, so no inline scripts; `style-src 'self' 'unsafe-inline'`; `img-src 'self' data: blob: https:`; `connect-src` self plus the API origin over https and wss; `frame-ancestors 'none'`; `object-src 'none'`), `X-Content-Type-Options`, `Referrer-Policy`, `X-Frame-Options`, `Permissions-Policy`. The CSP was exercised against the production build locally (no violations).
- If a feature needs a new external origin (an image CDN is already allowed through `https:`; a font host, an embed or an analytics script is not), change `vercel.ts`; that is a central change.
- Validated with the real Vercel CLI: `vercel build` succeeded offline with `VERCEL=1` and `API_ORIGIN` set, and the generated `config.json` contains the proxy route with its header transform. It has not been deployed.
- Vercel limits to design around: proxied requests time out at 120 s (hence direct streaming) and large bodies are capped (hence direct uploads).

### 5.2 Backend (Railway)

| Item | Value |
|---|---|
| Builder | Railpack (Railway's default). Detects Python from `requirements.txt` |
| Python | `.python-version` pins `3.13`, the version the test suite ran on. `RAILPACK_PYTHON_VERSION` overrides it |
| Start command | `python start-all.py` (also in the `Procfile`). Set it explicitly in the service settings if Railway does not pick up the Procfile |
| Port | Reads `PORT` from Railway |
| Healthcheck path | `/health` (`200` with `{"status":"healthy","database":"connected",…}`; `500` when the database is unreachable, which makes Railway mark the deploy unhealthy) |
| Healthcheck timeout | Allow ≥ 60 s: the first start runs migrations checks and seeds badges |
| Networking | Generate a public domain for the service (`*.up.railway.app`). HTTP requests may last up to 15 minutes while data flows; WebSockets are not subject to that limit |
| Config as code | Not used. Railway has deprecated `railway.json`/`railway.toml` in favour of a newer format that this project has not adopted. Everything above is set in the dashboard. **Unverified** which file format Railway now recommends; the dashboard settings work regardless |

`requirements.txt` lists `psycopg2` (not `-binary`). Railpack normally installs the libpq build dependency; if the build fails on `pg_config`, change it to `psycopg2-binary`. **Unverified.**

### 5.3 Creating the database

The Alembic history does not upgrade an **empty** database (known defect D14). Initialise a new database from the models and mark it as current:

```bash
# Railway: "Run a command" / railway run, or locally with DATABASE_NEW_URL pointed at Railway's public URL
python - <<'EOF'
from app import create_app
from extensions import db
from flask_migrate import stamp
app, _ = create_app()
with app.app_context():
    db.create_all()
    stamp(revision="head")
EOF
```

This was run against a scratch PostgreSQL database during preparation: 49 tables were created and `alembic_version` stamped. Run it once, with `SCHEDULER_ENABLED=false`. Afterwards use normal migrations (`flask db upgrade` needs the app factory; run it through the same pattern with `flask_migrate.upgrade()`).

### 5.4 Processes

Current default: **one `api` service** running `start-all.py`: Flask-SocketIO (threading mode, Werkzeug server) on the main thread, an RQ `SimpleWorker` in a background thread, and APScheduler in-process. This is the simplest thing that works and is fine while the user base is small.

When load or reliability matters, split it (all share one codebase and environment):

| Service | Command | Notes |
|---|---|---|
| `api` | `python app.py` (or a production WSGI server) | `SCHEDULER_ENABLED=false`. Socket.IO needs a single worker process or sticky sessions plus the Redis message queue |
| `worker` | `python worker.py` | `SCHEDULER_ENABLED=false`. Needs `REDIS_URL`, `DATABASE_NEW_URL`, `SECRET_KEY` and **all `MAIL_*`** variables |
| `scheduler` | one instance only | Exactly one process must run the scheduler (`SCHEDULER_ENABLED=true`) or jobs run twice |

The README mentions running `app.py` under Gunicorn; that path was not tested here.

---

## 6. Google sign-in

The sign-in button is a full-page navigation to `/api/google/start`; the callback returns through the same proxy. Because the proxy sends `x-forwarded-prefix: /api` and the backend honours it (`ProxyFix(x_prefix=1)`), the redirect URI the backend builds is `https://<vercel origin>/api/google/callback`.

1. In Google Cloud Console, add exactly that URI (and the local one, `http://localhost:5173/api/google/callback`) as an authorised redirect URI.
2. Set `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` on Railway.
3. After success the backend redirects to a relative `/student/...` URL. It resolves against the Vercel origin and is mapped to a SPA page by the `legacyRedirects` that Agent A declares.

**Unverified:** the whole flow needs real credentials and a deployed origin. Each preview deployment is a different origin and would need its own redirect URI, so test Google sign-in on production or a stable staging domain.

---

## 7. Operations

### 7.1 Logs, monitoring, rollbacks

- Vercel: deployment and function logs in the dashboard; every deployment is immutable and *Promote*/*Instant rollback* returns to a previous one. The frontend has no server state, so rollbacks are safe.
- Railway: service logs and deployment history; healthcheck-gated deploys keep the old release serving if `/health` fails.
- Point an external uptime monitor at `https://<vercel origin>/api/health`: it checks the proxy and the backend together. The `/health` payload deliberately exposes no configuration.
- Set `SENTRY_DSN` (backend). The frontend has no error-reporting integration yet; add one as a central change if wanted.
- Backend API and frontend can be deployed independently. The only coupling is the API contract; the stream-token endpoint and the 401/403 `code` field are additive, so an older frontend keeps working against the new backend. A new frontend needs the new backend (the socket and uploads require `/student/auth/stream-token`): deploy the backend first.

### 7.2 Client IP and rate limits

Pre-authentication routes (login, register, password reset) are rate-limited per client IP; authenticated routes are limited per user. The backend derives the IP with `ProxyFix(x_for=TRUSTED_PROXY_COUNT)`.

This deployment has **two different forwarding chains**:

- proxied calls: browser → Vercel → Railway edge → app
- direct calls (uploads, streams, socket): browser → Railway edge → app

One number cannot be right for both unless the forwarding behaviour of both platforms lines up, and this has **not been measured**. With `TRUSTED_PROXY_COUNT=0` every proxied request looks like it comes from the same address, which makes the per-IP limits one shared bucket for all users (a single noisy client can lock everyone out of login). Setting it too high lets a client spoof its address.

What to do on the first deploy:

1. Temporarily log `request.remote_addr`, `X-Forwarded-For`, `X-Real-IP` and `X-Forwarded-Host` for a login attempt made through the Vercel domain, and again for one made directly against the Railway domain from the same machine.
2. Choose the `TRUSTED_PROXY_COUNT` that yields your real IP for the **proxied** login (that is the route that matters; the direct routes are all authenticated and therefore keyed by user).
3. Remove the logging.

If the chain cannot be made reliable, the alternative is a small backend change to key pre-auth limits on a header that Vercel sets and Railway passes through. That is a backend decision and is not implemented.

### 7.3 Secrets

- Keep secrets in Railway's variables (or its secrets store), not in the repo. `.env` files are git-ignored; `frontend/.env.example` contains no secrets.
- A leaked `SECRET_KEY` allows forging sessions: rotate it immediately (everyone is signed out).
- The service-role key (`SERVICE_ROLE_KEY`) and Firebase credentials are backend-only.
- A log line that printed the raw `REDIS_URL` (with its password) was removed in this branch. If Railway logs from earlier deployments exist, rotate that Redis password.

### 7.4 Security headers and cookies, quick reference

| Concern | Where |
|---|---|
| CSP, frame, referrer, permissions headers for the SPA | `frontend/vercel.ts` |
| Cookie attributes, CSRF, stream-token scope | `routes/student/helpers.py` |
| CORS and Socket.IO origins | `app.py`, `CORS_ALLOWED_ORIGINS` |
| Rate limits | `services/rate_limit_service.py`, `RATE_LIMIT_*`, `TRUSTED_PROXY_COUNT` |

### 7.5 Preview deployments

Every preview gets a new `*.vercel.app` origin. The proxied features work on any preview if `API_ORIGIN` is set for the Preview environment. Anything that depends on the origin does not work on arbitrary previews: direct calls (not in `CORS_ALLOWED_ORIGINS`), Google sign-in (redirect URI) and email links (`PUBLIC_BASE_URL`). Use production or a stable staging project for those.

---

## 8. Local development

```bash
# 1. Services (any PostgreSQL and Redis you have)
export DATABASE_NEW_URL=postgresql://user:pass@localhost:5432/studyhub
export REDIS_URL=redis://localhost:6379/0
export SECRET_KEY=dev-only-change-me
export FLASK_ENV=development
export CORS_ALLOWED_ORIGINS=http://localhost:5173     # use "localhost", not 127.0.0.1
export SCHEDULER_ENABLED=false
# create the schema once (section 5.3), then:
python start-all.py                                    # listens on PORT (default 5001)

# 2. Frontend
cd frontend && cp .env.example .env.local && npm ci && npm run dev    # http://localhost:5173
```

Open `http://localhost:5173` (not `127.0.0.1`): the Engine.IO origin check compares against `CORS_ALLOWED_ORIGINS`. `/api` is proxied to `DEV_API_TARGET` including WebSockets, so cookies are first-party and nothing is cross-site, exactly as in production.

`RATE_LIMIT_ENABLED=false` is convenient locally.

Commands: `npm run check` (typecheck, lint, tests, build), `npm run test:watch`, `npm run preview` (serves the production build).

---

## 9. First deploy verification checklist

Do these in order on the real URLs. Each one closes an item this document marks **Unverified**.

1. **Backend up.** `curl https://<api>.up.railway.app/health` returns `healthy`.
2. **Proxy up.** `curl https://<app>.vercel.app/api/health` returns the same body. (The rewrite works, and `x-forwarded-prefix` is not breaking the route.)
3. **Headers.** `curl -I https://<app>.vercel.app/` shows the CSP; `curl -I https://<app>.vercel.app/some/deep/link` returns the SPA (`200`, not `404`).
4. **Sign-in.** In a clean browser profile, sign in. In devtools → Application → Cookies, for the **Vercel** origin: `access_token` and `refresh_token` are HttpOnly and Secure; `csrf_token` is readable. There are no cookies for the Railway origin.
5. **Safari and a Chrome profile with third-party cookies blocked.** Repeat step 4. Reload; the session must persist.
6. **Refresh.** Wait for the access token to expire (30 min) or delete only the `access_token` cookie; the next navigation must refresh silently (`users/me` 401 → `refresh-token` 200 → `users/me` 200 in the network tab).
7. **Sign-out** in one tab signs out a second tab.
8. **Direct path.** `POST /api/student/auth/stream-token` returns a token; the socket connects (status `connected`); one upload and one Learnora stream complete. In devtools, the preflight (`OPTIONS`) to Railway returns `200` with the right `Access-Control-Allow-Origin`.
9. **Email link.** Register a new user; the email link points at the Vercel origin, opens the SPA and verifies.
10. **Rate limits / client IP.** Do section 7.2.
11. **Google.** Complete a Google sign-in.
12. **Push.** (If used.) Register the service worker and send a test push.
13. **CSP.** Click through every page with the console open; there must be no CSP violation.

---

## 10. Known risks, summarised

| Risk | Status |
|---|---|
| Vercel→Railway proxy and first-party cookies in real Safari | Designed and tested against an equivalent local proxy; real-host test pending (checklist 4–6) |
| Client IP behind two proxies | Not measured; procedure in 7.2 |
| `start-all.py` on the Werkzeug development server in production | Works; split services before real load |
| Alembic cannot build an empty database | Workaround in 5.3 |
| Upload limit mismatch (16 MB enforced, 25/50 MB advertised) | Backend to reconcile |
| Railway config-as-code format | Dashboard settings used; format not confirmed |
| `psycopg2` build on Railpack | May need `psycopg2-binary` |
| Admin UI is server-rendered on the Railway origin | Needs its own sign-in there |
| Preview deployments and direct calls / Google | Need per-origin configuration |
