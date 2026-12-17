# StudyHub shared frontend foundation

This document describes the code that exists on the branch `feat/studyhub-react-shared-foundation`. Every path, name and behaviour below was checked against that code. Where something is *not* built, it says so.

Companion documents:

- [`STUDYHUB_PARALLEL_IMPLEMENTATION_PLAN.md`](STUDYHUB_PARALLEL_IMPLEMENTATION_PLAN.md): who builds what, route ownership, rules for the three feature agents.
- [`STUDYHUB_ENVIRONMENT_AND_DEPLOYMENT.md`](STUDYHUB_ENVIRONMENT_AND_DEPLOYMENT.md): Vercel, Railway, environment variables, CORS, health checks.

The frontend lives in [`frontend/`](frontend). The backend (Flask) is unchanged except for the auth additions listed in [section 4](#4-backend-changes-made-for-the-frontend).

---

## 1. Stack

| Concern | Choice | Notes |
|---|---|---|
| Build | Vite 8, TypeScript 6 (strict, `noUncheckedIndexedAccess`) | `@/` aliases `src/`. Node ≥ 22.22. |
| UI | React 19, Tailwind CSS 4 (`@theme inline` over CSS variables), `radix-ui` | One unified Radix package, no per-primitive installs. |
| Routing | React Router 8 (`react-router`, data router) | Routes are contributed by features (section 5). |
| Server state | TanStack Query 5 | The only place server data is cached. |
| Client state | Zustand 5 | Only the session store uses it today. See [section 7](#7-state-conventions). |
| Forms | React Hook Form + Zod 4 | `applyApiErrors` maps API field errors onto the form. |
| Realtime | `socket.io-client` 4.8 | Mounted once, inside the app shell. |
| Toasts | `sonner` | Mounted by `Toaster`; driven by the query client. |
| Tests | Vitest 5, Testing Library, MSW 3 | jsdom. MSW fails a test on any unhandled request. |
| Lint | ESLint 10 + `typescript-eslint` + `react-hooks` | `fetch` is a lint error outside `src/core/api` and tests. |
| Hosting | Vercel (`vercel.ts`) | See the deployment document. |

Scripts (run in `frontend/`): `npm run dev | build | preview | typecheck | lint | test | check`. `check` runs typecheck, lint, tests and build in that order and is what CI and every agent runs before pushing.

---

## 2. Directory map

```
frontend/
  vercel.ts                  Vercel routes: /api proxy, SPA fallback, security headers
  vite.config.ts             dev proxy (/api -> backend), vendor chunks, test config
  .env.example               every variable, with comments
  public/                    theme-init.js (no-flash theme), favicon
  src/
    main.tsx                 entry
    app/                     composition root (central, see the plan)
      App.tsx providers.tsx  providers + router
      feature.ts             defineFeature() contract
      registry.ts            discovers features, validates, merges
      registry-context.tsx   useRegistry()
      router.tsx             builds the route tree (zones, layouts, guards)
      paths.ts               the SPA URL contract (paths + patterns)
    core/                    infrastructure features may import but never edit
      api/                   the one HTTP client (+ SSE, upload, errors, CSRF, stream token)
      auth/                  session store, refresh, guards, permissions
      query/                 QueryClient, key factory, pagination, optimistic updates
      realtime/              Socket.IO provider and hooks
      theme/                 light | dark | system
      config/env.ts          validated public env
    components/
      ui/                    design-system primitives (section 9)
      feedback/              FullPageLoader, QueryBoundary
    layouts/                 AppShell, PublicLayout, navigation, error and 404 pages
    lib/                     small pure helpers (format, forms, safe-redirect, hooks)
    features/                one folder per feature; foundation seeds `foundation` and `auth`
    styles/                  tokens.css (design tokens), index.css (Tailwind wiring)
    test/                    MSW server, test setup, renderWithProviders + makeUser
```

---

## 3. Authentication and the cross-origin problem

### 3.1 The constraint

The frontend is on `*.vercel.app` and the API is on `*.up.railway.app`. Both suffixes are on the Public Suffix List, so the two are different *sites*, not just different origins. A cookie the API sets for itself is therefore **third-party** from the page's point of view. Safari blocks third-party cookies outright, and Chrome restricts them, so a design based on `SameSite=None` cookies sent straight from the browser to Railway cannot be relied on. No custom domain is assumed.

### 3.2 Options considered

| Option | Verdict |
|---|---|
| Browser calls Railway directly with `SameSite=None; Secure` cookies | Rejected. Blocked by Safari and by Chrome's third-party cookie restrictions. |
| Browser calls Railway directly with tokens in `localStorage` | Rejected. Long-lived credentials in JS-readable storage is exactly what the brief forbids and what XSS steals. |
| Tokens in memory only, refresh token in a cookie | Still needs a cookie to reach Railway cross-site. Same blocking problem. |
| Own auth proxy service or custom domain | Rejected. Extra infrastructure with no compelling reason. |
| **Same-origin proxy: Vercel rewrites `/api/*` to Railway** | **Chosen.** |

### 3.3 The chosen design

```
Browser ── https://app.vercel.app/api/student/... ──▶ Vercel ──rewrite──▶ https://api.up.railway.app/student/...
          (first-party cookies)                       (adds x-forwarded-prefix: /api)
```

- Every ordinary API call goes to **same-origin `/api/*`**. Vercel forwards it to Railway. The cookies the backend sets (`access_token`, `refresh_token` HttpOnly; `csrf_token` readable) are therefore first-party to the Vercel origin and use plain `SameSite=Lax; Secure`. Nothing depends on third-party cookie support.
- **CSRF** is the double-submit pattern. The client reads the `csrf_token` cookie and echoes it in `X-CSRF-Token` on every unsafe request (`src/core/api/csrf.ts`). The backend rejects a cookie-authenticated unsafe request without it (covered by `tests/integration/test_auth_lifecycle.py`).
- **Access tokens** live 30 minutes and **refresh tokens** 7 days, both HttpOnly. JavaScript never sees either.
- **Refresh rotation.** On a `401` the client calls `POST /student/refresh-token` once and retries the original request. The refresh is *single-flight within a tab* and guarded by a **Web Lock across tabs** (`src/core/auth/refresh.ts`), so two tabs never present the same refresh token and trip the backend's reuse detection. Other tabs learn about a sign-out or a new session through a `BroadcastChannel` (`channel.ts`).
- **Session persistence.** A reload calls `GET /student/users/me` (`initializeSession`, single-flight, so React StrictMode does not double-call). A visitor with no `csrf_token` cookie is treated as signed out *without* a network call.
- **Logout / revocation.** `POST /student/logout` clears the cookies, revokes the whole refresh-token rotation family server-side, disconnects the user's sockets and clears their push token; other tabs are signalled. The 30-minute access token is a stateless JWT and cannot be revoked, so a copy taken before logout stays valid until it expires (accepted: short lifetime, HttpOnly).
- **Nothing sensitive in `localStorage`.** The only keys it holds are `studyhub.theme` and UI preferences from `usePersistentState`.

### 3.4 What cannot go through the proxy: stream tokens

Three kinds of traffic go **directly** to Railway (`VITE_DIRECT_API_ORIGIN`):

| Traffic | Why not the proxy |
|---|---|
| Socket.IO | Vercel's documentation does not promise WebSocket proxying. |
| SSE streams (Learnora chat, post refinement, connection overview) | Vercel's proxied-request limit is 120 s. |
| File uploads | Request-body size caps on the proxy. |

Direct calls are cross-site, so cookies cannot authenticate them. Instead the client asks for a **stream token**:

- `POST /student/auth/stream-token` (cookie-authenticated, via the proxy) returns a JWT with `scope: "stream"` that lives **5 minutes**.
- The client sends it as `Authorization: Bearer …` (HTTP) or `auth.token` (socket handshake).
- The backend accepts a stream token **only on an allow-list of endpoints** (`STREAM_TOKEN_ENDPOINTS` in `routes/student/helpers.py`: Learnora chat and upload, post refine, post resource upload, connection overview, DM resource upload, avatar upload, thread avatar upload, thread attachment upload) and rejects it anywhere else with `403 token_scope`. A stream token cannot mint another one.
- A request authenticated by a valid stream token skips CSRF (it is not cookie-based, so it is not forgeable cross-site). A request with a cookie and no valid bearer still needs CSRF.
- The token is cached in memory and refreshed shortly before expiry. The socket's `auth` is a *function*, so every reconnect mints a fresh token.
- Because the direct requests send an `Authorization` header, they are CORS-preflighted: Railway must list the Vercel origin in `CORS_ALLOWED_ORIGINS` (see the deployment document).

Locally, `VITE_DIRECT_API_ORIGIN` is empty and those calls use the Vite dev proxy instead, so there is no CORS and no cross-site anything in development. Local and production differ by configuration only.

### 3.5 Error codes the client understands

The backend's 401/403 bodies now carry a machine-readable `code`: `auth_required`, `token_expired`, `invalid_token`, `user_not_found`, `token_scope`. `src/core/api/errors.ts` maps responses to an `ApiError` with a `kind`:

`network`, `timeout`, `aborted`, `unauthenticated`, `session_expired`, `registration_incomplete`, `forbidden`, `not_found`, `conflict`, `validation`, `payload_too_large`, `rate_limited`, `server`, `unknown`.

`ApiError` also exposes `status`, `code`, `fieldErrors` (for `validation`) and `retryAfterSeconds` (for `rate_limited`). 5xx messages are replaced with a generic sentence so stack traces and SQL never reach the screen.

### 3.6 Guards and permissions (`src/core/auth`)

| Export | Behaviour |
|---|---|
| `RequireAuth` | Layout guard for the app zone. Loader while initialising; retry screen if the server is unreachable (`unavailable`, so a network blip never signs you out); redirect to `/login?next=…` (plus `reason=expired` after losing a session); redirect to `/complete-registration` if the account is not `approved`. |
| `PublicOnly` | Wraps guest routes. A signed-in, approved user is redirected to a *safe* `?next=` or `/`. A signed-in but *pending* user is allowed through so they can finish registration. |
| `RequirePermission` | Route-level gate that renders a 403 state. |
| `Can` | Inline conditional UI. |
| `useAuth()` | `{ status, user, can(permission) }`. |
| `useCurrentUser()` | The user, asserting the page is under `RequireAuth`. |

Permissions are `app.use`, `moderation.access`, `admin.access`, derived from `role`. **They are a UX convenience, not a security boundary.** The backend enforces everything. Object-level rights (can this user edit this post?) always come from the API payload and are never recomputed in the client.

`safeRedirectPath()` (`src/lib/safe-redirect.ts`) is the only way to honour `?next=`. It rejects absolute URLs, protocol-relative URLs and backslash tricks.

---

## 4. Backend changes made for the frontend

All in commit `153d26f`, with tests.

| Change | Where |
|---|---|
| `POST /student/auth/stream-token`, the stream scope and endpoint allow-list | `routes/student/auth.py`, `routes/student/helpers.py` |
| CSRF skipped only for a *valid* stream bearer | `routes/student/__init__.py` |
| Socket handshake reads `auth.token` first, then the cookie | `services/websocket_messages.py` |
| CSRF cookie lifetime raised to the refresh-token lifetime (7 days) so it outlives the 30-minute access token | `routes/student/helpers.py` |
| `code` on 401/403 bodies | `routes/student/helpers.py` |
| `users/me` and `auth/me` rate-limited | `routes/student/auth.py` |
| `ProxyFix(x_prefix=1)` so `url_for(_external=True)` honours `x-forwarded-prefix: /api` (OAuth redirect URIs) | `app.py` |
| CORS `max_age=600`, `Retry-After` exposed | `app.py` |
| Removed a log line that printed the raw `REDIS_URL` (it contains a password) | `extensions.py` |

Tests: `tests/integration/test_stream_token.py` (15 tests: 12 HTTP/cookie, 3 socket handshake) and a new case in `tests/integration/test_auth_lifecycle.py`. The full backend suite ran green (2840 passed, 63 skipped; the skips need a PostgreSQL URL for concurrency tests).

---

## 5. Routing and the feature registry

### 5.1 One file per feature

A feature is one folder, `src/features/<id>/`, whose entry is `feature.ts` (or `.tsx`) with a default export:

```ts
export default defineFeature({
  id: 'threads',
  appRoutes: [{ path: '/threads', lazy: async () => ({ Component: (await import('./pages/list')).ThreadsPage }), handle: handle({ title: 'Threads' }) }],
  nav: [{ id: 'threads.list', label: 'Threads', to: '/threads', icon: Users, order: 210, mobile: true }],
})
```

`registry.ts` finds every `src/features/*/feature.ts(x)` with `import.meta.glob`, so **no shared file is edited to add a feature**. That is what lets three agents work in parallel without merge conflicts.

### 5.2 The contract (`src/app/feature.ts`)

| Field | Purpose |
|---|---|
| `id` | Unique feature id. |
| `appRoutes` | Signed-in, fully registered pages, rendered inside `AppShell`. |
| `guestRoutes` | Visitor-only pages (login, register) in `PublicLayout`. |
| `publicRoutes` | Anyone, in `PublicLayout` (verify email, reset password, **complete registration**). |
| `standaloneRoutes` | Anyone, no layout. |
| `legacyRedirects` | `{ from: '/student/posts/:postId', to: '/posts/:postId' }`. Old server-rendered URLs that still arrive from emails, push notifications and OAuth redirects. Params, query and hash are carried across. |
| `nav` | Sidebar / mobile entries: `id`, `label`, `to`, `icon`, `order`, optional `section` (`main`, `secondary`, `staff`), `permission`, `mobile`, `end`, `useBadge`. |
| `headerActions` | Small components rendered in the header (the notification bell). |
| `userMenu` | Extra items in the account menu. |

Route `handle` carries `title` (the document title), `fullBleed` (edge-to-edge content for chat and editors) and `placeholder`.

Validation at startup (and in `registry.test.tsx`): duplicate feature ids, duplicate route paths (across all zones) and duplicate nav ids **throw**. A route marked `placeholder: true` is silently replaced by a real route with the same path; two real routes with the same path fail.

### 5.3 The route tree (`src/app/router.tsx`)

```
RootLayout (navigation progress bar)
├── standaloneRoutes                       no layout
├── PublicLayout
│   ├── PublicOnly → guestRoutes           /login, /register …
│   └── publicRoutes                       /verify-email/:token, /complete-registration …
└── RequireAuth → AppShell
    ├── appRoutes                          everything signed-in
    └── *  → NotFoundPage                  404 inside the shell
```

Error boundaries sit on pathless children, so a crashing page renders *inside* the shell or public layout and the navigation stays usable. Every page is lazy-loaded (`lazy:`), so a feature adds no weight to the first load until it is visited.

### 5.4 URL contract (`src/app/paths.ts`)

`paths` holds every planned SPA URL (`paths.post(id)`, `paths.thread(id)`, `paths.profile(username)` …) and `patterns` holds the matching `:param` patterns. Links that cross a feature boundary use these helpers; features never import each other's pages. `paths.test.ts` checks that each builder matches its pattern and that nothing is duplicated or unencoded.

### 5.5 Seeded features

| Feature | Contents |
|---|---|
| `foundation` | A placeholder `/` (replaced when the feed registers `/`) and, in development only, `/design-system`, a gallery of every primitive. |
| `auth` | `/login`, the reference implementation of a form + mutation + guarded redirect. The Entry agent adds the rest of the auth pages here. |

---

## 6. The API client (`src/core/api`)

One client. Feature code imports `api` from `@/core/api` and **never** calls `fetch`, `XMLHttpRequest` or Axios (ESLint bans `fetch` and `window.fetch` outside `src/core/api` and tests; Axios is not installed; the plan forbids raw `XMLHttpRequest` in review).

```ts
import { api } from '@/core/api'

const post = await api.get<Post>(`/student/posts/${id}`, { signal })                     // envelope.data
const page = await api.raw.get<FeedBody>('/student/posts/feed', { query: { cursor } })  // whole body
await api.post('/student/posts/create', body, { idempotencyKey: true })
await api.upload('/student/profile/avatar/upload', form, { onProgress })                 // XHR, direct
for await (const ev of api.stream('/student/learnora/api/chat', { body, signal })) { … } // SSE, direct
```

| Feature | Behaviour |
|---|---|
| Paths | The backend's own paths (`/student/posts/feed`). The client prepends `VITE_API_BASE_PATH` (`/api`). |
| Envelope | `api.get/post/put/patch/delete<T>()` resolve to the envelope's `data` (`undefined` when the backend omitted it). `api.raw.*<TBody>()` resolve to the whole JSON body for routes with top-level extras (`has_more`, `next_cursor`, `total`). |
| Options | `query` (undefined/null skipped, arrays repeat the key), `body` (objects → JSON; `FormData`/`Blob`/string pass through), `headers`, `signal`, `timeoutMs` (default 30 s), `retries`, `idempotencyKey`, `transport` (`proxy` default, `direct`), `skipAuthRefresh`, `responseType` (`json` | `blob` | `text`). |
| Cancellation | `signal` is combined with the timeout. TanStack Query passes its own signal, so navigating away cancels the request. Aborts surface as `kind: 'aborted'` and never toast. |
| Retries | GET/HEAD retry twice on network errors and 502/503/504 with backoff. Writes never retry unless the caller passes `retries` (only safe with `idempotencyKey`). The backend honours `Idempotency-Key` on post and comment creation. |
| CSRF | Added automatically to unsafe proxy requests. |
| 401 | One silent refresh and retry; if that fails the session is marked expired and the user is sent to `/login?reason=expired`. A 401 on a *direct* call invalidates the stream token and retries once. |
| 403 | `forbidden` (or `registration_incomplete`, which routes to `/complete-registration`). |
| Uploads | `api.upload` uses XHR for real progress and cancellation, goes direct to Railway with a stream token, default timeout 5 minutes. |
| Streams | `api.stream` is an async generator of parsed SSE events (`SseParser` handles chunk boundaries, comments and multi-line data). |

Timestamps: the backend returns **naive UTC** strings. Always use `parseServerDate` / `formatRelativeTime` / `formatDate` from `@/lib/format`, never `new Date(string)`.

Not built: generated types from `openapi.yml`. Each feature declares the response types it uses next to its API module. See the plan for the rule that keeps them honest.

---

## 7. State conventions

There are exactly three kinds of state, each with one tool:

| State | Tool | Rule |
|---|---|---|
| Server data | TanStack Query | Never copy query data into Zustand or `useState`. |
| URL state (filters, tabs, pagination cursor, selected id) | Router (`useSearchParams`, route params) | If a user might share or bookmark it, it belongs in the URL. |
| Session | Zustand (`useSessionStore`, read through `useAuth`) | Owned by the foundation. Features do not add global stores without using the central-change procedure. |
| Local UI state | `useState` / `useReducer`, `usePersistentState` for per-viewer preferences | |

Query conventions (`src/core/query`):

- `createQueryKeys('posts')` gives `all`, `lists()`, `list(filters)`, `details()`, `detail(id)` and `sub(name, …)`. Every feature declares its key factory once and uses it for both reads and invalidation.
- Defaults: `staleTime` 30 s, `gcTime` 5 min, retry up to twice and only for network, timeout and server errors, refetch on window focus.
- A background refetch that fails while data is on screen shows one deduplicated toast; a first-load failure is rendered by the component (`QueryBoundary` / `ErrorState`).
- Mutation errors toast automatically. Pass `meta: { errorToast: false }` when the form shows the error itself; `meta: { successMessage }` shows a success toast.
- `toCursorPage`, `toOffsetPage`, `cursorPagination`, `flattenPages` adapt the backend's two pagination shapes to `useInfiniteQuery`.
- `useOptimisticMutation` is the standard cancel → patch cache → roll back on error → reconcile recipe (likes, bookmarks, read marks).

`QueryBoundary` renders skeleton, error (with retry) and empty states around a query so pages do not hand-roll them.

---

## 8. Realtime (`src/core/realtime`)

`RealtimeProvider` is mounted inside `AppShell`, so it exists only for signed-in users. It connects with a fresh stream token on every (re)connect, tears down on sign-out and exposes:

- `useRealtimeStatus()` → `'idle' | 'connecting' | 'connected' | 'disconnected'`
- `useSocket()` → the socket or `null`
- `useSocketEvent(event, handler)` → subscribes for the lifetime of the component; the handler may change without resubscribing

Features **consume** the socket; they never create one. The backend's event names are listed in `API_REFERENCE.md` and `services/websocket_messages.py`.

---

## 9. Design system: "Reading Room"

Goal: a calm study desk, not a generic dashboard. Flat paper-like surfaces, thin rules, one confident teal, generous type.

### 9.1 Tokens (`src/styles/tokens.css`)

All colour, radius, shadow and font decisions are CSS variables, exposed to Tailwind through `@theme inline` in `index.css`. Light, dark and "system" (follows the OS) are all defined.

| Group | Utilities | Notes |
|---|---|---|
| Surfaces | `bg-bg`, `bg-surface`, `bg-sunken`, `bg-overlay` | Paper-neutral background (`#F6F7F5` light); cards are 1 px rules, not shadows. |
| Text | `text-fg`, `text-muted` | |
| Lines | `border-line`, `border-control` | `control` is the stronger border for inputs. |
| Brand | `bg-primary`, `text-primary-fg`, `bg-primary-soft`, `bg-secondary` | Deep teal `#0F6B6B`. |
| Accent | `bg-accent`, `bg-accent-soft` | Marigold. **Reserved for reputation and streaks.** Do not use it for general emphasis. |
| Status | `success`, `warning`, `danger`, `info`, each with `-soft` | |
| Focus | `ring-focus` | Visible on every interactive element. |
| Radii | `rounded-sm` 6 · `rounded-md` 10 · `rounded-lg` 16 | |
| Shadow | `shadow-float` | **Only** for floating layers (menus, dialogs, toasts). |
| Fonts | `font-sans` Plus Jakarta Sans · `font-title` DM Serif Display · `font-mono` JetBrains Mono | Serif is for page titles only. |
| Breakpoints | `sm` 640 · `md` 768 · `lg` 1024 · `xl` 1280 | Mobile first. |
| Motion | 100 / 160 / 240 ms | `prefers-reduced-motion` is respected. |

`src/styles/tokens.test.ts` computes the WCAG contrast of every foreground/background pair in both themes and fails the build below AA. If you add a colour pair, add it to that test.

Not used, on purpose: gradients, glassmorphism, purple, oversized rounded cards, drop shadows on static surfaces.

### 9.2 Primitives (`src/components/ui`)

Buttons and inputs: `Button` (variants, `loading`), `Input`, `Textarea`, `Select`, `Checkbox`, `Switch`, `Field` + `Label` (wires label, hint and error to the control with the right ARIA), `SearchInput` (debounced, clearable).
Surfaces: `Card`, `Separator`, `Table`, `Tabs`, `Badge`, `Avatar` / `UserAvatar` (initials fallback).
Overlays: `Dialog`, `ConfirmDialog`, `DropdownMenu`, `Tooltip`, `Toaster`. All Radix-based: focus trap, Escape, focus return, `aria-*`.
Feedback and structure: `Spinner`, `Skeleton`, `EmptyState`, `ErrorState` (copy and actions chosen from `ApiError.kind`), `FormError`, `InfoBanner`, `PageHeader`, `Breadcrumbs`, `Pagination`, `LoadMore`.

`/design-system` (development builds only) renders all of them in light and dark.

One component was adapted from 21st.dev: the dashboard shell layout (component 43212 by @isaiahbjork) informed `layouts/app-shell.tsx`. It was re-skinned with the tokens above, rewritten for the registry-driven navigation and credited in a comment. Nothing else was imported, and no 21st.dev runtime dependency exists.

---

## 10. Layouts (`src/layouts`)

| Layout | Contents |
|---|---|
| `AppShell` | Collapsible sidebar on `lg+`; a Radix drawer below. A bottom bar with up to four `mobile: true` destinations plus "More". Header with `headerActions` and the user menu (theme switch, `userMenu` items, sign out). Skip-to-content link. Focus moves to the main region after navigation. Navigation progress bar. Realtime mounted here. **No feature pages are hard-coded**: everything comes from the registry. |
| `PublicLayout` | Ruled-notebook background and a centred column for auth pages. |
| `NotFoundPage`, `RouteErrorBoundary` | Rendered inside whichever layout is active. |
| `LegacyRedirect` | Backs `legacyRedirects`. |

The sidebar groups items by `section` (`main`, `secondary` "More", `staff`), sorts by `order`, hides items whose `permission` the user lacks and renders `useBadge()` counts.

---

## 11. Shared utilities (`src/lib`)

Test helpers (`src/test/render.tsx`): `renderWithProviders(ui, { route, path, user })` mounts a page with theme, a test `QueryClient`, tooltips, a memory router and a seeded session; `makeUser()` builds a complete `CurrentUser`; `server` / `API` from `src/test/server.ts` register MSW handlers.

`cn` (class merging); `format.ts` (`parseServerDate`, `formatDate`, `formatDateTime`, `formatRelativeTime`, `formatNumber`, `formatCompact`, `formatBytes`); `forms.ts` (`applyApiErrors`); `safe-redirect.ts`; `use-debounced-value.ts`; `use-document-title.ts`; `use-persistent-state.ts` (localStorage, wrapped in try/catch, for per-viewer preferences only).

---

## 12. Verification performed

Run from a working tree of this branch; the numbers are from real runs.

| Check | Result |
|---|---|
| `tsc -b --noEmit` | clean |
| `eslint .` | clean |
| `vitest run` | **157 tests, 12 files, all passing**: contrast (both themes), API client (success, error kinds, retries, timeouts, abort, CSRF, 401 refresh, direct transport), SSE parser, upload, query helpers, formatting, safe redirect, auth store and guards, registry validation, layouts, realtime, paths |
| `vite build` | succeeds; main chunk 77 kB plus three vendor chunks (react 320 kB, data 189 kB, radix 103 kB; 100 / 57 / 34 kB gzipped) |
| `vercel build` (real CLI, offline, `VERCEL=1`, `API_ORIGIN` set) | succeeds; generated `config.json` contains the `/api` proxy with the `x-forwarded-prefix` transform |
| Backend `pytest tests/unit tests/integration` | 2840 passed, 63 skipped |
| Browser run (Playwright, Chromium) against the **real backend** and Vite dev server | 16 / 16 checks, no console errors: visitor redirected with no API calls; `?next` preserved; server error shown for bad credentials; client validation; login; CSRF cookie readable and ~7 days; session cookies HttpOnly; session survives reload; expired access token refreshed silently (`users/me 401 → refresh-token 200 → users/me 200`); dark theme; 404 inside the shell; no horizontal scroll at 390 px; mobile drawer; sign-out clears cookies and closes the protected route |
| The same run against the **production build** served with the production CSP | passes; no CSP violations in the console |
| Socket path | after login the backend log shows `POST /student/auth/stream-token 200` followed by a connected socket |

### What was not tested

- **A real Vercel → Railway deployment.** The proxy, cookies on a `*.vercel.app` origin, Safari behaviour and the direct-to-Railway CORS preflight are designed and unit/integration tested but have not been exercised across real hosts. That is the first thing to verify after deploying (checklist in the deployment document).
- **Client IP seen by the backend behind Vercel and Railway** (rate limiting is per IP on pre-auth routes). See the deployment document, "Known risks".
- **Google sign-in through the proxy** (needs real OAuth credentials and a registered redirect URI).
- **Firebase push** and the service worker.
- Screen-reader testing. Keyboard operation, focus management and contrast were checked; assistive technology was not run.
- No feature pages exist yet, so there is no end-to-end coverage of product flows beyond sign-in, sign-out and the shell.

---

## 13. Known gaps in the foundation

| Gap | Impact |
|---|---|
| No generated API types | Each feature hand-writes response types. Drift is caught only by tests. |
| The Alembic history does not upgrade an empty database (backend defect D14) | A fresh Railway database must be created with `db.create_all()` and stamped (deployment document). |
| `start-all.py` runs the web server, worker and scheduler in one process on Werkzeug's development server | Works, but is not a production WSGI server. See the deployment document for the recommended split. |
| Upload limits disagree: `MAX_CONTENT_LENGTH` is 16 MB while some routes advertise 25 / 50 MB | The API client surfaces `payload_too_large`. The backend should reconcile the numbers. |
| Admin and moderation UI is not rebuilt | `/admin` stays server-rendered on the API origin. |
