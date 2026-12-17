# StudyHub parallel implementation plan

Three independent agents build the StudyHub React frontend on top of the shared foundation. This document is their contract. Read it fully, then read [`STUDYHUB_SHARED_FOUNDATION.md`](STUDYHUB_SHARED_FOUNDATION.md) (what the code does) and [`STUDYHUB_ENVIRONMENT_AND_DEPLOYMENT.md`](STUDYHUB_ENVIRONMENT_AND_DEPLOYMENT.md) (how it runs).

**Base branch for all three agents:** `feat/studyhub-react-shared-foundation` (merge it to `main` first if you prefer to branch from `main`; the instructions are the same).

## Contents

1. [Rules that apply to every agent](#1-rules-that-apply-to-every-agent)
2. [How the work is split, and why](#2-how-the-work-is-split-and-why)
3. [Agent A: Entry & Community](#3-agent-a-entry--community)
4. [Agent B: Collaboration & Messaging](#4-agent-b-collaboration--messaging)
5. [Agent C: Growth & AI](#5-agent-c-growth--ai)
6. [Shared-file reference and the change procedure](#6-shared-file-reference-and-the-change-procedure)
7. [Directory ownership](#7-directory-ownership)
8. [Registering a feature](#8-registering-a-feature)
9. [Conventions: API, auth, state, design, testing](#9-conventions-api-auth-state-design-testing)
10. [Crossing feature boundaries](#10-crossing-feature-boundaries)
11. [Git, branches and merging](#11-git-branches-and-merging)
12. [Complete route ownership table](#12-complete-route-ownership-table)
13. [Integration checklist](#13-integration-checklist)
14. [Known dependencies and unresolved issues](#14-known-dependencies-and-unresolved-issues)

---

## 1. Rules that apply to every agent

1. **Inspect the foundation first.** Check out the base branch, run `cd frontend && npm ci && npm run check`, open `/design-system` (`npm run dev`), read `src/app/feature.ts`, `src/app/paths.ts`, `src/features/auth/` (the reference feature) and `src/core/api/client.ts`. Do this before writing code.
2. **Do not redesign the architecture.** Routing, auth, the API client, query conventions, tokens and layouts are decided. If something is wrong or missing, use the change procedure in [section 6](#6-shared-file-reference-and-the-change-procedure); do not work around it with a local copy.
3. **One HTTP client.** Import `api` from `@/core/api`. No `fetch`, `XMLHttpRequest`, Axios, or a second wrapper. ESLint blocks `fetch`; reviewers block the rest.
4. **Do not invent backend endpoints.** The backend is the contract (`routes/`, `openapi.yml`, `API_REFERENCE.md`). If the UI needs something that does not exist, write it in your `docs/handoff/<agent>-backend-gaps.md` (create the folder) with the path you expected, the payload, and the screen that needs it, ship the screen without it (hide or disable the control), and tell the lead. Do not add backend routes yourself.
5. **Stay in your lane.** You own the directories in [section 7](#7-directory-ownership). You may *read* everything. You may not edit another agent's feature folder, even to fix a typo; open a note for its owner.
6. **No new dependencies** without the change procedure. The foundation already ships everything the screens need (forms, dialogs, tables, tabs, toasts, realtime, dates). A date library, a state library, an icon pack or a rich-text editor is a central decision.
7. **No secrets in the browser.** Only `VITE_*` variables reach the bundle and they are public. Never put keys, tokens or credentials in code, `.env` files that are committed, or tests.
8. **Use the design system.** Tokens and primitives only (see [section 9.4](#94-design)). No hard-coded colours, no gradients, no glass effects, no purple, no oversized rounded cards.
9. **Definition of done for a PR:** `npm run check` passes; every new route is lazy, has a `handle.title`, a loading state, an error state, an empty state, works at 390 px and 1280 px in light and dark, and is operable with the keyboard; tests cover the happy path, a failure path and any permission branch; the routes you claim in [section 12](#12-complete-route-ownership-table) are covered by the screens you built or are marked "not built" in your PR description.

---

## 2. How the work is split, and why

The product has three natural journeys that touch different data and different backend modules. The split follows those journeys, the shared data each one owns, the backend blueprints behind them and the UI dependencies between them. It does **not** balance route counts mechanically: 303 routes is a poor unit because many are one-line toggles on a screen that already exists.

| | **A: Entry & Community** | **B: Collaboration & Messaging** | **C: Growth & AI** |
|---|---|---|---|
| Journey | Join the product, then read, write and discover content | Find people, work with them, talk to them, be told things | Improve: your profile, homework, AI tutor, progress |
| Owns the data | Registration state, posts, comments, bookmarks, tags, search index views | Connections, help requests, threads and members, DMs, notifications | Profile and settings, assignments and homework help, Learnora conversations, reputation, badges, leaderboard, analytics |
| Backend modules | `auth.py` (pre-session half), `posts/*`, `search.py`, `google` OAuth, onboarding half of `connections` | `connections/*`, `messages.py`, `threads/*`, `notifications.py`, `websocket_messages.py`, `websocket_threads.py` | `profile.py`, `homework.py`, `learnora/`, `leaderboard.py`, `badges.py`, `reputation.py`, `analytics.py` |
| Routes (see table) | 92 | 105 | 86 |
| Realtime | none of its own | DMs, typing, presence, thread rooms, unread counts | activity-feed subscription |
| Streaming / uploads | post refine (SSE), post attachments | DM and thread attachments | Learnora chat (SSE), attachments, avatar |
| Nav band | 100–199 | 200–299 | 300–399 |

Why this cut:

- **A first.** It contains the entry journey (register, verify, complete registration, sign in with Google, onboarding) and the home feed, which is what every user sees. It is also the most self-contained: it depends on nobody else's UI.
- **B is one agent because its parts share state.** Notifications, unread badges, presence, DMs and threads all ride the same socket and invalidate each other's caches (a new message updates the DM list, the unread badge and the notification count). Splitting messaging from threads from connections would create three agents editing the same realtime handlers.
- **C is the "progress" half.** Profile, homework, Learnora and the gamification screens (reputation, badges, leaderboard, analytics) read the same user-stats payloads, so one agent keeps those views consistent.
- **Why connections' onboarding endpoints belong to A:** the three `connections/onboarding/*` routes are only used by the first-run flow, so they stay with the agent who builds first-run.

**Dependency order.** None of the agents blocks another. Cross-feature needs are met by links (`paths.*`) and by a tiny `public.ts` barrel per feature (see [section 10](#10-crossing-feature-boundaries)). Each agent merges a first PR within its first session that adds its `feature.ts` and `public.ts` stubs so the others can compile against them.

---

## 3. Agent A: Entry & Community

**Mission.** A visitor can register, verify, finish registration, sign in (password or Google), reset a forgotten password, complete onboarding, and then read, write, search and discover posts.

**Screens.**

| Screen | Path | Zone |
|---|---|---|
| Register | `/register` | guest |
| Verify email | `/verify-email/:token` | public |
| Forgot password | `/forgot-password` | guest |
| Reset password | `/reset-password/:token` | public |
| Complete registration (username, password) | `/complete-registration` | **public** (the user is signed in but still pending, so it must not be a guest route) |
| Onboarding (suggested connections, first-run) | `/onboarding` | app |
| Feed | `/` | app (replaces the foundation's placeholder) |
| My posts | `/posts/mine` | app |
| Post detail with comments | `/posts/:postId` | app |
| Compose / edit post | `/posts/new`, `/posts/:postId/edit` | app |
| Bookmarks and folders | `/bookmarks` | app |
| Tags | `/tags`, `/tags/:tag` | app |
| Search (posts, users, threads, tags; history; suggestions) | `/search` | app |
| Post AI tools (refine, ask Learnora) | panel inside post detail and composer | app |

`/login` already exists (`src/features/auth`). Extend that feature; do not replace the login page.

**Owns:** `src/features/auth/` (extend), `src/features/feed/`, `src/features/posts/`, `src/features/search/`.
(Create `bookmarks` and `tags` as sub-folders of `posts`, or as their own feature folders, as you prefer, but only these four top-level ids.)

**Nav (band 100–199):** Home `/` (order 100, `end`, `mobile`), Search (120, `mobile`), Bookmarks (130, `secondary`). Header action: a "New post" button (order 100). User menu: none.

**Query key scopes:** `posts`, `comments`, `bookmarks`, `tags`, `search`.

**Legacy redirects to declare** (old server URLs that still arrive from emails, OAuth and notifications):

| From | To |
|---|---|
| `/student/login` | `/login` |
| `/student/register` | `/register` |
| `/student/verify-email/:token` | `/verify-email/:token` |
| `/student/verify-reset/:token` | `/reset-password/:token` |
| `/student/reset-password` | `/forgot-password` |
| `/student/complete-registration` | `/complete-registration` |
| `/student/onboard/:email` | `/complete-registration` |
| `/student/profile/homepage` | `/` |
| `/student/posts/view/:postId` | `/posts/:postId` |
| `/student/search` | `/search` |

**Special cases you must handle.**

- `POST /student/login` can return a legacy `redirect` such as `/student/complete-registration?email=…`; map it to an SPA path, never follow it (see `LoginResult` and the login page).
- Emails are built from `PUBLIC_BASE_URL`. In production that must be the **Vercel** origin, so `…/student/verify-email/<token>` lands on the SPA and the legacy redirect above sends it to the real page, which then calls `POST /api/student/verify-email/<token>`.
- Google sign-in is a full-page navigation to `/api/google/start`, **not** an XHR. The callback comes back through the same proxy and redirects to a relative `/student/...` URL, which the redirects above handle. The button belongs on `/login` and `/register`.
- "Forgot password" uses `POST /student/validate-user` (the backend's name for it) and always answers with the same message whether or not the account exists. Show that message as is.
- Composer: use an `Idempotency-Key` (`api.post(path, body, { idempotencyKey: true })`) on post and comment creation. Attachments go through `api.upload` (direct to Railway).
- Post refinement is an SSE stream (`api.stream`), with a Stop button wired to an `AbortController`.

**Depends on:** B's `ConnectButton` for post-author cards (optional; link to the profile instead until it exists); C's profile pages via `paths.profile(username)` links.

**Exports (`src/features/posts/public.ts`):** `PostCard`, `usePost(id)`. C may embed `PostCard` on profiles (pinned and own posts).

**Must not:** edit the guards, the login page's contract with `AUTH_PATHS`, or the session store; add global stores; build the marketing landing page (`/`, `/student/features`, `/student/demo` Jinja pages) unless the lead asks. Visitors to `/` are sent to `/login` by `RequireAuth`.

---

## 4. Agent B: Collaboration & Messaging

**Mission.** Students find each other, form connections, ask for help, work in study threads, send direct messages and are notified of everything, live.

**Screens.**

| Screen | Path |
|---|---|
| Connections: my connections, requests (received / sent), suggestions, blocked | `/connections` (tabs via `?tab=`) |
| Help request detail and volunteers; "find help" and broadcast dialogs | `/connections/help/:requestId` |
| Threads: discover, my threads, invites, join requests | `/threads` (tabs) |
| Create thread | `/threads/new` |
| Thread room: messages, members, pinned, search, meeting notes, AI actions | `/threads/:threadId` (`fullBleed`) |
| Thread settings | `/threads/:threadId/settings` |
| Direct messages: conversation list | `/messages` |
| Conversation | `/messages/:partnerId` (`fullBleed`) |
| Notifications list and preferences | `/notifications`, `/notifications/settings` |
| Header bell and unread badges | header action and `useBadge` |
| Push notification opt-in and service worker | `public/firebase-messaging-sw.js` |

**Owns:** `src/features/connections/`, `src/features/threads/`, `src/features/messages/`, `src/features/notifications/`, and `public/firebase-messaging-sw.js`.

**Nav (band 200–299):** Connections (200, `mobile`, badge = pending received requests), Threads (210, `mobile`), Messages (220, `mobile`, badge = unread DMs). Header action: notification bell with unread count (order 200).

**Query key scopes:** `connections`, `help`, `threads`, `messages`, `notifications`.

**Realtime (consume only; never create a socket).** Use `useSocketEvent` and `useSocket().emit`. Server handlers: `services/websocket_messages.py` (`send_message`, `typing`, `mark_read`, `delete_message_for_me`, `delete_message_for_everyone`, `add_message_reaction`, `remove_message_reaction`, `get_online_status`, `request_unread_count`, `sync_state`, `ping`) and `services/websocket_threads.py` (`join_thread_room`, `leave_thread_room`, `send_thread_message`, `thread_typing`, `edit_thread_message`, `delete_thread_message`, `pin_thread_message`, `mark_thread_read`, `request_ai_response`, `thread_ai_action` and more). Read both files for payloads and for the error events (`message_error`, `thread_error`, `auth_error`). On reconnect call `sync_state` and invalidate the message queries. Keep the socket event → query-cache wiring in one `realtime.ts` per feature.

**Legacy redirects to declare:**

| From | To |
|---|---|
| `/student/` | `/threads` |
| `/student/threads/view/:threadId` | `/threads/:threadId` |
| `/student/connections/help/:requestId` | `/connections/help/:requestId` |

**Special cases.**

- Attachments (`/student/messages/resources/upload`, `/student/threads/:id/messages/upload`, `/student/threads/:id/avatar`) use `api.upload` and therefore need the stream token; they are already on the backend allow-list.
- `GET /student/connections/overview/:userId` is an SSE stream (`api.stream`).
- The service worker must be served from the site root of the Vercel origin, so it lives in `frontend/public/`. Its Firebase **web** config is public by design, but adding `VITE_FIREBASE_*` variables and the registration code is a central change (section 6).
- Thread and DM message lists need cursor pagination and optimistic sends; reuse `cursorPagination` and `useOptimisticMutation`.

**Depends on:** C's profile page via `paths.profile(username)`; A's `PostCard` is not needed.

**Exports (`src/features/connections/public.ts`):** `ConnectButton({ userId })` (state-aware: connect, pending, connected, blocked), `useUnreadCounts()`. A and C embed `ConnectButton` on cards and profiles. Also export `MessageButton({ userId })` from `src/features/messages/public.ts`.

**Must not:** open its own socket; poll when a socket event exists; edit `RealtimeProvider`.

---

## 5. Agent C: Growth & AI

**Mission.** Students manage their identity, track and share homework, use the Learnora AI tutor and see their progress.

**Screens.**

| Screen | Path |
|---|---|
| Public profile | `/u/:username` |
| My profile | `/profile` (alias of `/u/<me>` with edit affordances) |
| Settings: profile, academic info, skills and learning goals, study schedule, avatar, visibility, connection settings | `/settings` (nested sections via `?section=`) |
| Homework: my assignments, help feed, my help requests, helping, submission detail | `/homework` |
| Activity feed and pulse | `/activity` |
| Learnora chat and conversation list | `/learnora`, `/learnora/:conversationId` (`fullBleed`) |
| Leaderboard (global, department, connections, nearby, rising, my rank) | `/leaderboard` |
| Badges (mine, available, progress, top earners) | `/badges` |
| Reputation (levels, history, stats) | `/reputation` |
| Analytics (overview, engagement, impact, insights, heatmap, weekly summary, export) | `/analytics` |

**Owns:** `src/features/profile/`, `src/features/settings/`, `src/features/homework/`, `src/features/learnora/`, `src/features/progress/` (leaderboard, badges, reputation, analytics).

**Nav (band 300–399):** Homework (300, `mobile`), Learnora (310, `mobile`), Leaderboard (320), Badges (330, `secondary`), Analytics (340, `secondary`). User menu: Profile (order 100), Settings (order 110), Reputation (order 120).

**Query key scopes:** `profile`, `homework`, `learnora`, `leaderboard`, `badges`, `reputation`, `analytics`, `activity`.

**Legacy redirects to declare:**

| From | To |
|---|---|
| `/student/profile/view/:username` | `/u/:username` |
| `/student/profile/me` | `/profile` |
| `/student/learnora/` | `/learnora` |

**Special cases.**

- Learnora chat is an SSE stream with attachments. Use `api.stream` for the reply and `api.upload` for the attachment; support Stop (abort), retry and the `409` "conversation busy" response (`conversation_id` is a form field, so send `FormData`).
- Avatar upload and removal: `api.upload` then update `useSessionStore().patchUser({ avatar })` so the header updates without a reload.
- Profile settings are many small PATCH/POST calls; use one form per section with `applyApiErrors`.
- `POST /student/leaderboard/snapshot` is staff-only; do not build UI for it.
- Charts: use plain SVG or CSS built from the tokens (there is no chart library). Adding one is a central decision.

**Depends on:** B's `ConnectButton` and `MessageButton` on the public profile (render them only when the exports exist; until then show a link); A's `PostCard` for pinned and own posts.

**Exports (`src/features/profile/public.ts`):** `UserLink({ user })` (avatar + name linking to `paths.profile`), `ReputationBadge({ level })`.

**Must not:** put the marigold accent colour on anything but reputation and streaks (it is reserved for them); build admin screens.

---

## 6. Shared-file reference and the change procedure

### 6.1 Who owns what

| File or folder | Owner | May others edit? |
|---|---|---|
| `src/app/feature.ts`, `registry.ts`, `router.tsx`, `providers.tsx`, `App.tsx`, `registry-context.tsx` | Foundation | Central change only |
| `src/app/paths.ts` | Foundation | Central change only (adding a path you own is a "small central change", below) |
| `src/core/**` (api, auth, query, realtime, theme, config) | Foundation | Central change only |
| `src/components/ui/**`, `src/components/feedback/**` | Foundation | Central change only. Need a variant? Compose, or request it |
| `src/layouts/**` | Foundation | Central change only |
| `src/styles/tokens.css`, `index.css` | Foundation | Central change only |
| `src/lib/**` | Foundation | Add a **new** file freely; editing an existing one is central |
| `src/test/**` | Foundation | Central change only |
| `eslint.config.js`, `vite.config.ts`, `vercel.ts`, `tsconfig*.json`, `package.json`, `package-lock.json`, `index.html`, `.env.example` | Foundation | Central change only |
| `src/features/auth/`, `foundation/` | A (auth) / Foundation | A extends `auth/`; nobody edits `foundation/` |
| `src/features/<id>/**` | The owning agent | No |
| `STUDYHUB_*.md` | Lead | Lead only |
| Backend (`*.py`, `migrations/`, `templates/`) | Backend owner | Nobody on this plan. Report gaps |

### 6.2 Changing a shared file

Most work never touches shared files. When it must:

1. **Check it is really needed.** Can you compose existing primitives? Pass a `className`? Build it inside your feature folder? Prefer those.
2. **Open a central-change PR on its own branch** `central/<short-name>` from the *current base branch*, containing only that change, with tests, and a description that says what you needed and which screens use it. Never mix it into a feature PR.
3. **Keep it additive and backwards compatible**: a new optional prop, a new export, a new token. Do not rename or remove anything others may already use.
4. The lead reviews and merges it promptly. Meanwhile, rebase your feature branch on the new base once it merges. If you are blocked, stub locally and keep going; do not fork the file.
5. **Small central change (no wait needed):** adding a path to `paths.ts` for a route you own, or a dependency-free helper file in `src/lib/`. Do it in a dedicated one-purpose commit on your feature branch; it merges with your PR. Because `paths.ts` already lists every planned path, this should be rare.
6. **Dependencies:** adding to `package.json` is always a central-change PR, because `package-lock.json` conflicts are painful. Say why the existing libraries are insufficient.

### 6.3 What the foundation guarantees you will not have to touch

Adding a route, a nav item, a header action, a user-menu entry or a legacy redirect never requires editing a shared file: it is all in your `feature.ts`.

---

## 7. Directory ownership

```
frontend/src/features/
  foundation/      Foundation  (placeholder home, /design-system)   nobody else edits
  auth/            A           (login exists; A adds register, verify, reset, complete-registration, onboarding)
  feed/            A
  posts/           A           (+ comments, bookmarks, tags)
  search/          A
  connections/     B
  threads/         B
  messages/        B
  notifications/   B
  profile/         C
  settings/        C
  homework/        C
  learnora/        C
  progress/        C           (leaderboard, badges, reputation, analytics)
frontend/public/firebase-messaging-sw.js    B
docs/handoff/<a|b|c>-backend-gaps.md        the respective agent
```

Inside a feature folder, use this layout (see `features/auth/` for the pattern):

```
features/<id>/
  feature.ts          registration only; no logic
  public.ts           the ONLY file other features may import (optional)
  api.ts              typed functions over `api` + query-key factory (`createQueryKeys('<scope>')`)
  types.ts            response and payload types
  schemas.ts          Zod schemas for forms
  hooks/              useXxx query and mutation hooks
  components/         feature-private components
  pages/              route components, one file per page, default-exported lazily
  *.test.tsx          next to the code they test
```

---

## 8. Registering a feature

1. Create `src/features/<id>/feature.ts`:

```ts
import { MessageSquare } from 'lucide-react'
import { defineFeature, handle } from '@/app/feature'
import { paths, patterns } from '@/app/paths'

export default defineFeature({
  id: 'messages',
  appRoutes: [
    {
      path: paths.messages,
      lazy: async () => ({ Component: (await import('./pages/conversation-list')).ConversationListPage }),
      handle: handle({ title: 'Messages' }),
    },
    {
      path: patterns.conversation,
      lazy: async () => ({ Component: (await import('./pages/conversation')).ConversationPage }),
      handle: handle({ title: 'Conversation', fullBleed: true }),
    },
  ],
  nav: [{ id: 'messages.inbox', label: 'Messages', to: paths.messages, icon: MessageSquare, order: 220, mobile: true, useBadge: useUnreadMessages }],
  legacyRedirects: [],
})
```

2. That is all. The registry discovers the file. Run `npm run dev`; your route and nav item appear.
3. **Zones:** signed-in pages → `appRoutes`; visitors only → `guestRoutes`; anyone → `publicRoutes`; no layout → `standaloneRoutes`. Pages for *pending* users (`/complete-registration`) are `publicRoutes`.
4. **Replacing a placeholder:** register the same path without `placeholder: true` (the feed does this for `/`). Two real routes on one path fail `npm test` and the dev server with a message naming both zones.
5. **Always** use `lazy:` for pages, `paths`/`patterns` for paths, a unique `id` prefixed with your feature id for each nav item, and the order band from your contract.
6. A page that needs a dynamic title calls `useDocumentTitle(post.title)`.
7. Permissions: a staff-only page goes under `RequirePermission` and its nav item sets `permission`. The server still enforces it.

---

## 9. Conventions: API, auth, state, design, testing

### 9.1 API

- `api.ts` in your feature wraps the client: one function per endpoint, typed request and response, and nothing else.

```ts
// features/posts/api.ts
import { api } from '@/core/api'
import { createQueryKeys } from '@/core/query/keys'
import { cursorPagination, toCursorPage } from '@/core/query/pagination'

export const postKeys = createQueryKeys('posts')

export const getPost = (id: number, signal?: AbortSignal) => api.get<PostDetail>(`/student/posts/${id}`, { signal })
export const createPost = (input: CreatePostInput) => api.post<{ id: number }>('/student/posts/create', input, { idempotencyKey: true })
```

- Paths are the backend's paths exactly as listed in [section 12](#12-complete-route-ownership-table). Never prefix `/api` yourself.
- Pass `signal` from the query function so navigation cancels in-flight requests.
- Use `api.raw.*` only when the route returns top-level fields beside `data` (`has_more`, `next_cursor`, `total`).
- Writes are not retried. Use `idempotencyKey` for creates and never enable `retries` on anything else.
- Show server field errors with `applyApiErrors(form, error)`; show everything else with the mutation's default toast.
- **Response types are hand-written** against the real payloads. Check the payload (`routes/…`, a curl against a local backend, or `API_REFERENCE.md`) before typing it; do not guess fields. Mark optional fields optional.
- Timestamps are naive UTC: use `@/lib/format`.
- Uploads: `api.upload(path, formData, { onProgress, signal })`; streams: `api.stream(path, { body, signal })`. Both need `VITE_DIRECT_API_ORIGIN` in deployed environments and use the dev proxy locally.

### 9.2 Auth and permissions

- Do not read cookies or tokens. Use `useAuth()` / `useCurrentUser()`.
- A page under `appRoutes` can assume a signed-in, approved user.
- Hide controls with `Can` / `permission`, but treat the API response (`permissions.can_edit`, `is_author`) as the truth for object-level rights.
- 401s are handled for you (refresh, then redirect). Do not add your own redirects to `/login`.
- `?next=` must go through `safeRedirectPath`.

### 9.3 State

Server data in TanStack Query with your `createQueryKeys` scope; shareable state in the URL; local state in components; no new global stores. After a mutation, invalidate with your key factory (`postKeys.lists()`), or use `useOptimisticMutation` for toggles. Wrap lists and detail pages in `QueryBoundary` for the loading, error and empty states.

### 9.4 Design

- Colour, spacing, radius, shadow and font only through the Tailwind utilities generated from the tokens (`bg-surface`, `text-muted`, `border-line`, `rounded-md`, …). No arbitrary hex values, no `bg-gradient-*`, no `backdrop-blur`, no purple/violet/indigo, no `shadow-lg` on static content.
- Page title: `PageHeader`. Page titles are the only place for `font-title`.
- Marigold (`accent`) is only for reputation and streaks.
- Forms: `Field` + `Input`/`Select`/…; one primary `Button` per view; destructive confirmations use `ConfirmDialog`.
- Lists on mobile: single column, tap targets ≥ 40 px, no horizontal page scroll at 390 px.
- Check each screen in light and dark.
- Need a component the primitives do not cover (a rich editor, a date picker, a chart)? Look for a Radix-based or 21st.dev starting point, adapt it to the tokens, keep it inside your feature, and credit the source in a comment. Promoting it to `components/ui` is a central change.

### 9.5 Testing

- Vitest + Testing Library. `renderWithProviders(<Page />, { route, path, user })` from `@/test/render` mounts a page with providers and a seeded session. `makeUser()` builds a user.
- Network: register MSW handlers with `server.use(http.get(`${API}/student/...`, …))` from `@/test/server`. A request with no handler **fails the test**; that is intentional.
- For every screen: the loaded state, an empty state, an error state (return a 500 or 403 and assert the message) and one interaction. For every mutation: success and rejection. For permission branches: both sides.
- Tests live next to the code. Do not mock `@/core/api`; mock the network.
- Before pushing: `cd frontend && npm run check`. Do not claim a flow works unless a test or a manual run exercised it, and say which in the PR.

---

## 10. Crossing feature boundaries

1. **Links:** build URLs with `paths.*` (`<Link to={paths.profile(user.username)}>`). No imports needed.
2. **Components:** import only from another feature's `public.ts`:

| Export | Owner | Consumers |
|---|---|---|
| `ConnectButton`, `useUnreadCounts` (`features/connections/public`) | B | A (post cards), C (profile) |
| `MessageButton` (`features/messages/public`) | B | C (profile) |
| `UserLink`, `ReputationBadge` (`features/profile/public`) | C | A, B |
| `PostCard`, `usePost` (`features/posts/public`) | A | C |

3. **Stub first.** In your first PR, publish `public.ts` with the real signatures and a minimal working implementation (a plain link is fine). Consumers must code against the signature, and must tolerate the export being a basic version.
4. **Never** import from another feature's `pages/`, `components/`, `api.ts` or `hooks/`. If you need its data, call the same endpoint through your own `api.ts`; duplication of a 3-line fetch is cheaper than coupling.
5. Shared cache keys: do not read or invalidate another feature's query keys. If a mutation of yours changes their data (a connection accepted changes a profile's button), expose an `invalidate…` function in your `public.ts`.

---

## 11. Git, branches and merging

- Base: `feat/studyhub-react-shared-foundation` (or `main` once it is merged).
- Branches: `feat/studyhub-agent-a-entry-community`, `feat/studyhub-agent-b-collaboration`, `feat/studyhub-agent-c-growth-ai`. Central changes: `central/<name>`.
- Commits: small and reviewable; one logical change each (a page, a hook set, a test file). Imperative subject under ~70 characters. No generated files, no `dist/`, no `.env`.
- Author identity: whatever the repository owner configures. **Do not add co-author or tool-attribution trailers** to commits or PR descriptions.
- Rebase on the base branch daily (`git fetch && git rebase origin/<base>`); never force-push a shared branch and never rewrite history that others have pulled.
- Merge order is free. Each agent opens PRs into the base branch in vertical slices (auth pages, then feed list, then post detail …), not one giant PR at the end. A PR must pass `npm run check`.
- Conflicts are expected only in `package-lock.json` (avoided by the dependency rule) and `paths.ts`. If one occurs, keep both sides' additions.
- Before merging a feature PR the author confirms the checklist in [section 13](#13-integration-checklist) for the routes in the PR.

---

## 12. Complete route ownership table

Every route the Flask app registers (`app.url_map`), generated from the running application so it cannot drift from the code: **303 routes**. The earlier audit counted 302; the 303rd is `POST /student/auth/stream-token`, added by the foundation. Flask's built-in `GET /static/<path:filename>` is not counted.

**Owners:** *Foundation (done)* is already implemented. *A / B / C* are the agents. *None* means no SPA screen should be built.

| Owner | Routes |
|---|---|
| Foundation (done) | 7 |
| Agent A: Entry & Community | 92 |
| Agent B: Collaboration & Messaging | 105 |
| Agent C: Growth & AI | 86 |
| None (infrastructure, server-rendered admin, staff-only job) | 13 |
| **Total** | **303** |

**Auth column:** `public` = no token decorator (some of these still read the cookie); `user` = `token_required`; `moderator`, `admin`, `staff` = role-restricted.

**Flags:**

| Flag | Meaning |
|---|---|
| `PAGE` | A server-rendered Jinja page. It is **obsolete as a backend page**; its SPA replacement is named in the note. Keep the URL only as a `legacyRedirects` source. The POST/JSON side of mixed GET+POST routes (login, register, …) is still the live API. |
| `DUP` | Duplicate or overlapping endpoint. Use the named alternative; do not build a second UI for it. |
| `OBSOLETE` | Dead or replaced; do not call. |
| `CHECK` | Ambiguous shape or behaviour. Verify against the backend before building. |
| `SERVER` | Server-rendered and staying on the API origin. |
| `DEFERRED` | Marketing page outside this rewrite. |
| `STAFF` | Staff-only; no student UI. |

Three route groups are not reachable from the new frontend as they stand:

- **`/admin/*` (9 routes):** the admin panel and its JSON endpoints are server-rendered Flask. Through the Vercel proxy the page itself would load (`ProxyFix(x_prefix=1)` makes `url_for` emit `/api/static/...`), but its JavaScript (`static/js/admin/*.js`) calls hard-coded absolute `/admin/...` URLs, which on the Vercel origin hit the SPA instead of `/api/admin/...`. Opened directly on the Railway origin the JavaScript works, but the session cookie was issued to the Vercel origin, so staff must sign in there through the server-rendered `/student/login` page first (not tested). Rebuilding the admin and moderation UI in React is a later phase (section 14).
- **`/google/google` and `/google/google/authorized`:** Flask-Dance default URLs shadowed by the custom `/google/start` and `/google/callback`; nothing links to them.
- **The ten `PAGE` routes:** see above.


#### Foundation (done) — 7 routes

| # | Method | Backend path | Auth | SPA surface | Flag | Note |
|---|---|---|---|---|---|---|
| 1 | GET,POST | `/student/login` | public | Session core (done in foundation) → foundation |  |  |
| 2 | POST | `/student/logout` | public | Session core (done in foundation) → foundation |  |  |
| 3 | POST | `/student/refresh-token` | public | Session core (done in foundation) → foundation |  |  |
| 4 | GET | `/student/users/me` | user | Session core (done in foundation) → foundation |  |  |
| 5 | GET | `/student/auth/me` | user | Session core (duplicate of users/me) → foundation | DUP | Same payload as `users/me`; do not call. |
| 6 | GET | `/student/verify-auth` | public | Session core (duplicate of users/me) → foundation | DUP | Diagnostic duplicate of `users/me`; do not call. |
| 7 | POST | `/student/auth/stream-token` | user | Session: stream token → foundation |  |  |

#### Agent A — 92 routes

| # | Method | Backend path | Auth | SPA surface | Flag | Note |
|---|---|---|---|---|---|---|
| 8 | GET | `/google/callback` | public | Auth: Google sign-in → button on `/login` and `/register` |  |  |
| 9 | GET | `/google/google` | public | Auth: Google sign-in → button on `/login` and `/register` | OBSOLETE | Flask-Dance default start URL; replaced by `/google/start`. |
| 10 | GET | `/google/google/authorized` | public | Auth: Google sign-in → button on `/login` and `/register` | OBSOLETE | Flask-Dance default callback; replaced by `/google/callback`. |
| 11 | GET | `/google/start` | public | Auth: Google sign-in → button on `/login` and `/register` |  |  |
| 12 | GET | `/student/reset-password` | public | Auth: forgot / reset password → `/forgot-password`, `/reset-password/:token` | PAGE | Jinja page, replaced by SPA `/forgot-password`; keep only as a `/student/...` legacy redirect. |
| 13 | GET,POST | `/student/set-password` | public | Auth: forgot / reset password → `/forgot-password`, `/reset-password/:token` |  |  |
| 14 | POST | `/student/validate-user` | public | Auth: forgot / reset password → `/forgot-password`, `/reset-password/:token` |  |  |
| 15 | GET,POST | `/student/verify-reset/<token>` | public | Auth: forgot / reset password → `/forgot-password`, `/reset-password/:token` |  |  |
| 16 | POST | `/student/check-username` | public | Auth: register / verify / complete registration → `/register`, `/verify-email/:token`, `/complete-registration` |  |  |
| 17 | POST | `/student/clear-session` | public | Auth: register / verify / complete registration → `/register`, `/verify-email/:token`, `/complete-registration` | CHECK | Clears the Google handoff session; call from the cancel path of onboarding. |
| 18 | GET,POST | `/student/complete-registration` | public | Auth: register / verify / complete registration → `/register`, `/verify-email/:token`, `/complete-registration` |  |  |
| 19 | GET | `/student/google_temp_info` | public | Auth: register / verify / complete registration → `/register`, `/verify-email/:token`, `/complete-registration` | CHECK | Server-session Google handoff; verify it works through the `/api` proxy. |
| 20 | GET,POST | `/student/onboard/<email>` | public | Auth: register / verify / complete registration → `/register`, `/verify-email/:token`, `/complete-registration` |  |  |
| 21 | GET,POST | `/student/register` | public | Auth: register / verify / complete registration → `/register`, `/verify-email/:token`, `/complete-registration` |  |  |
| 22 | POST | `/student/resend-verification` | public | Auth: register / verify / complete registration → `/register`, `/verify-email/:token`, `/complete-registration` |  |  |
| 23 | GET,POST | `/student/verify-email/<token>` | public | Auth: register / verify / complete registration → `/register`, `/verify-email/:token`, `/complete-registration` |  |  |
| 24 | DELETE | `/student/posts/<int:post_id>/bookmark` | user | Bookmarks → `/bookmarks` |  |  |
| 25 | POST | `/student/posts/<int:post_id>/bookmark` | user | Bookmarks → `/bookmarks` |  |  |
| 26 | PUT | `/student/posts/<int:post_id>/bookmark` | user | Bookmarks → `/bookmarks` |  |  |
| 27 | POST | `/student/posts/bookmark/toggle` | user | Bookmarks → `/bookmarks` | DUP | Use `PUT/DELETE /posts/<id>/bookmark`. |
| 28 | GET | `/student/posts/bookmarked` | user | Bookmarks → `/bookmarks` |  |  |
| 29 | PATCH | `/student/posts/bookmarks/<int:bookmark_id>` | user | Bookmarks → `/bookmarks` |  |  |
| 30 | POST | `/student/posts/bookmarks/bulk-remove` | user | Bookmarks → `/bookmarks` |  |  |
| 31 | GET | `/student/posts/bookmarks/folders` | user | Bookmarks → `/bookmarks` |  |  |
| 32 | POST | `/student/posts/bookmarks/folders` | user | Bookmarks → `/bookmarks` |  |  |
| 33 | DELETE | `/student/posts/bookmarks/folders/<int:folder_id>` | user | Bookmarks → `/bookmarks` |  |  |
| 34 | PATCH | `/student/posts/bookmarks/folders/<int:folder_id>` | user | Bookmarks → `/bookmarks` |  |  |
| 35 | POST | `/student/posts/bookmarks/move` | user | Bookmarks → `/bookmarks` |  |  |
| 36 | GET | `/student/posts/bookmarks/stats` | user | Bookmarks → `/bookmarks` |  |  |
| 37 | POST | `/student/posts/bookmarks/status` | user | Bookmarks → `/bookmarks` |  |  |
| 38 | POST | `/student/posts/bulk/bookmark` | user | Bookmarks → `/bookmarks` |  |  |
| 39 | GET | `/student/posts/by-status` | user | Feed → `/`, `/posts/mine` |  |  |
| 40 | GET | `/student/posts/by-type` | user | Feed → `/`, `/posts/mine` |  |  |
| 41 | GET | `/student/posts/feed` | user | Feed → `/`, `/posts/mine` |  |  |
| 42 | GET | `/student/posts/my-posts` | user | Feed → `/`, `/posts/mine` |  |  |
| 43 | GET | `/` | public | Marketing landing (deferred) → — | PAGE | Jinja page, replaced by SPA `/`; keep only as a `/student/...` legacy redirect. |
| 44 | GET,POST | `/student/demo` | public | Marketing page (deferred) → — | DEFERRED | Marketing page; not part of the app rewrite. |
| 45 | GET | `/student/features` | public | Marketing page (deferred) → — | DEFERRED | Marketing page; not part of the app rewrite. |
| 46 | POST | `/student/connections/onboarding/connect-all` | user | Onboarding: first connections → `/onboarding` |  |  |
| 47 | POST | `/student/connections/onboarding/connect/<int:target_user_id>` | user | Onboarding: first connections → `/onboarding` |  |  |
| 48 | GET | `/student/connections/onboarding/suggestions` | user | Onboarding: first connections → `/onboarding` |  |  |
| 49 | PATCH | `/student/posts/<int:post_id>/apply-refinement` | user | Posts: AI tools → `/posts/:postId` (AI panel), `/posts/new` |  |  |
| 50 | POST | `/student/posts/<int:post_id>/ask-learnora` | user | Posts: AI tools → `/posts/:postId` (AI panel), `/posts/new` |  |  |
| 51 | POST | `/student/posts/<int:post_id>/refine` | user | Posts: AI tools → `/posts/:postId` (AI panel), `/posts/new` |  |  |
| 52 | DELETE | `/student/comments/<int:comment_id>` | user | Posts: comments → `/posts/:postId` |  |  |
| 53 | PATCH | `/student/comments/<int:comment_id>` | user | Posts: comments → `/posts/:postId` |  |  |
| 54 | POST | `/student/comments/<int:comment_id>/like` | user | Posts: comments → `/posts/:postId` |  |  |
| 55 | POST | `/student/comments/<int:comment_id>/mark-helpful` | user | Posts: comments → `/posts/:postId` |  |  |
| 56 | GET | `/student/comments/<int:comment_id>/replies` | user | Posts: comments → `/posts/:postId` |  |  |
| 57 | GET | `/student/comments/<int:comment_id>/resources` | user | Posts: comments → `/posts/:postId` |  |  |
| 58 | POST | `/student/comments/create` | user | Posts: comments → `/posts/:postId` |  |  |
| 59 | PATCH | `/student/posts/<int:post_id>/edit` | user | Posts: composer → `/posts/new`, `/posts/:postId/edit` |  |  |
| 60 | POST | `/student/posts/create` | user | Posts: composer → `/posts/new`, `/posts/:postId/edit` |  |  |
| 61 | POST | `/student/posts/resource/upload` | user | Posts: composer → `/posts/new`, `/posts/:postId/edit` |  |  |
| 62 | GET | `/student/posts/<int:post_id>/resources` | user | Posts: detail → `/posts/:postId` |  |  |
| 63 | DELETE | `/student/posts/<int:post_id>` | user | Posts: detail & actions → `/posts/:postId`, feed cards |  |  |
| 64 | GET | `/student/posts/<int:post_id>` | user | Posts: detail & actions → `/posts/:postId`, feed cards |  |  |
| 65 | GET | `/student/posts/<int:post_id>/comments` | user | Posts: detail & actions → `/posts/:postId`, feed cards |  |  |
| 66 | POST | `/student/posts/<int:post_id>/follow` | user | Posts: detail & actions → `/posts/:postId`, feed cards |  |  |
| 67 | DELETE,PUT | `/student/posts/<int:post_id>/like` | user | Posts: detail & actions → `/posts/:postId`, feed cards |  |  |
| 68 | POST | `/student/posts/<int:post_id>/mark-solution` | user | Posts: detail & actions → `/posts/:postId`, feed cards |  |  |
| 69 | POST | `/student/posts/<int:post_id>/mark-solved` | user | Posts: detail & actions → `/posts/:postId`, feed cards |  |  |
| 70 | GET | `/student/posts/<int:post_id>/metrics` | user | Posts: detail & actions → `/posts/:postId`, feed cards |  |  |
| 71 | GET | `/student/posts/<int:post_id>/options-menu` | user | Posts: detail & actions → `/posts/:postId`, feed cards |  |  |
| 72 | GET | `/student/posts/<int:post_id>/quick-view` | user | Posts: detail & actions → `/posts/:postId`, feed cards |  |  |
| 73 | POST | `/student/posts/<int:post_id>/react` | user | Posts: detail & actions → `/posts/:postId`, feed cards |  |  |
| 74 | POST | `/student/posts/<int:post_id>/report` | user | Posts: detail & actions → `/posts/:postId`, feed cards |  |  |
| 75 | DELETE | `/student/posts/<int:post_id>/unfollow` | user | Posts: detail & actions → `/posts/:postId`, feed cards |  |  |
| 76 | POST | `/student/posts/<int:post_id>/unmark-solution` | user | Posts: detail & actions → `/posts/:postId`, feed cards |  |  |
| 77 | POST | `/student/posts/<int:post_id>/unmark-solved` | user | Posts: detail & actions → `/posts/:postId`, feed cards |  |  |
| 78 | POST | `/student/posts/<int:post_id>/view` | user | Posts: detail & actions → `/posts/:postId`, feed cards |  |  |
| 79 | GET | `/student/posts/view/<int:post_id>` | user | Posts: detail (legacy page) → `/posts/:postId` | PAGE | Jinja page, replaced by SPA `/posts/:postId`; keep only as a `/student/...` legacy redirect. |
| 80 | GET | `/student/search` | user | Search & discovery → `/search` | PAGE | Jinja page, replaced by SPA `/search`; keep only as a `/student/...` legacy redirect. |
| 81 | GET | `/student/search/discovery/for-you` | user | Search & discovery → `/search` |  |  |
| 82 | GET | `/student/search/filters/class-levels` | public | Search & discovery → `/search` |  |  |
| 83 | GET | `/student/search/filters/departments` | public | Search & discovery → `/search` |  |  |
| 84 | GET | `/student/search/global` | user | Search & discovery → `/search` |  |  |
| 85 | DELETE | `/student/search/history` | user | Search & discovery → `/search` |  |  |
| 86 | GET | `/student/search/history` | user | Search & discovery → `/search` |  |  |
| 87 | POST | `/student/search/history` | user | Search & discovery → `/search` |  |  |
| 88 | GET | `/student/search/posts` | user | Search & discovery → `/search` |  |  |
| 89 | GET | `/student/search/posts/trending` | user | Search & discovery → `/search` |  |  |
| 90 | GET | `/student/search/posts/unanswered` | user | Search & discovery → `/search` |  |  |
| 91 | GET | `/student/search/suggestions` | user | Search & discovery → `/search` |  |  |
| 92 | GET | `/student/search/tags/popular` | public | Search & discovery → `/search` | DUP | Overlaps `/student/posts/tags`; use one source for tag lists. |
| 93 | GET | `/student/search/threads` | user | Search & discovery → `/search` |  |  |
| 94 | GET | `/student/search/threads/open` | user | Search & discovery → `/search` | DUP | Overlaps `/student/threads/open`. |
| 95 | GET | `/student/search/unified` | user | Search & discovery → `/search` |  |  |
| 96 | GET | `/student/search/users` | user | Search & discovery → `/search` |  |  |
| 97 | GET | `/student/search/users/top-contributors` | user | Search & discovery → `/search` |  |  |
| 98 | GET | `/student/posts/tags` | user | Tags → `/tags`, `/tags/:tag` |  |  |
| 99 | GET | `/student/posts/tags/<tag>` | user | Tags → `/tags`, `/tags/:tag` |  |  |

#### Agent B — 105 routes

| # | Method | Backend path | Auth | SPA surface | Flag | Note |
|---|---|---|---|---|---|---|
| 100 | GET | `/student/connections/<int:connection_id>/details` | user | Connections → `/connections` |  |  |
| 101 | GET | `/student/connections/<int:connection_id>/notes` | user | Connections → `/connections` |  |  |
| 102 | POST,PUT | `/student/connections/<int:connection_id>/notes/update` | user | Connections → `/connections` |  |  |
| 103 | POST | `/student/connections/accept/<int:request_id>` | user | Connections → `/connections` |  |  |
| 104 | GET | `/student/connections/available-now` | user | Connections → `/connections` |  |  |
| 105 | POST | `/student/connections/block/<int:user_id>` | user | Connections → `/connections` |  |  |
| 106 | GET | `/student/connections/blocked/list` | user | Connections → `/connections` |  |  |
| 107 | DELETE | `/student/connections/cancel/<int:request_id>` | user | Connections → `/connections` |  |  |
| 108 | GET | `/student/connections/list` | user | Connections → `/connections` |  |  |
| 109 | POST | `/student/connections/mark-received-seen` | user | Connections → `/connections` |  |  |
| 110 | POST | `/student/connections/mark-sent-seen` | user | Connections → `/connections` |  |  |
| 111 | GET | `/student/connections/mutual/<int:user_id>` | user | Connections → `/connections` | DUP | Overlaps `mutuals/discover`; use per-user list on the profile. |
| 112 | GET | `/student/connections/mutuals/discover` | user | Connections → `/connections` |  |  |
| 113 | GET | `/student/connections/online` | user | Connections → `/connections` |  |  |
| 114 | GET | `/student/connections/online/count` | user | Connections → `/connections` |  |  |
| 115 | GET | `/student/connections/online/department` | user | Connections → `/connections` |  |  |
| 116 | GET | `/student/connections/overview/<int:user_id>` | user | Connections → `/connections` |  |  |
| 117 | POST | `/student/connections/reject/<int:request_id>` | user | Connections → `/connections` |  |  |
| 118 | DELETE | `/student/connections/remove/<int:user_id>` | user | Connections → `/connections` |  |  |
| 119 | POST | `/student/connections/request/<int:user_id>` | user | Connections → `/connections` |  |  |
| 120 | GET | `/student/connections/requests/received` | user | Connections → `/connections` |  |  |
| 121 | GET | `/student/connections/requests/sent` | user | Connections → `/connections` |  |  |
| 122 | GET | `/student/connections/search` | user | Connections → `/connections` | DUP | Overlaps `/student/search/users`. |
| 123 | POST | `/student/connections/settings` | user | Connections → `/connections` |  |  |
| 124 | GET | `/student/connections/suggestions` | user | Connections → `/connections` |  |  |
| 125 | GET | `/student/connections/suggestions/flat` | user | Connections → `/connections` | DUP | Flat variant of `suggestions`. |
| 126 | POST | `/student/connections/unblock/<int:user_id>` | user | Connections → `/connections` |  |  |
| 127 | GET | `/student/connections/unseen/received` | user | Connections → `/connections` |  |  |
| 128 | GET | `/student/connections/unseen/sent` | user | Connections → `/connections` |  |  |
| 129 | GET | `/student/connections/help/<int:request_id>` | user | Connections: help requests → `/connections/help/:requestId` |  |  |
| 130 | POST | `/student/connections/help/<int:request_id>/volunteer` | user | Connections: help requests → `/connections/help/:requestId` |  |  |
| 131 | GET | `/student/connections/help/<int:request_id>/volunteers` | user | Connections: help requests → `/connections/help/:requestId` |  |  |
| 132 | POST | `/student/connections/help/broadcast` | user | Connections: help requests → `/connections/help/:requestId` |  |  |
| 133 | POST | `/student/connections/help/find` | user | Connections: help requests → `/connections/help/:requestId` |  |  |
| 134 | DELETE | `/student/messages/<int:message_id>/delete-for-everyone` | user | Direct messages → `/messages`, `/messages/:partnerId` |  |  |
| 135 | DELETE | `/student/messages/<int:message_id>/delete-for-me` | user | Direct messages → `/messages`, `/messages/:partnerId` |  |  |
| 136 | POST | `/student/messages/<int:message_id>/mark-read` | user | Direct messages → `/messages`, `/messages/:partnerId` |  |  |
| 137 | POST | `/student/messages/block/<int:user_id>` | user | Direct messages → `/messages`, `/messages/:partnerId` |  |  |
| 138 | GET | `/student/messages/can-message/<int:user_id>` | user | Direct messages → `/messages`, `/messages/:partnerId` |  |  |
| 139 | DELETE | `/student/messages/clear/<int:partner_id>` | user | Direct messages → `/messages`, `/messages/:partnerId` |  |  |
| 140 | GET | `/student/messages/conversation/<int:partner_id>` | user | Direct messages → `/messages`, `/messages/:partnerId` |  |  |
| 141 | GET | `/student/messages/conversations` | user | Direct messages → `/messages`, `/messages/:partnerId` |  |  |
| 142 | POST | `/student/messages/mark-all-read/<int:partner_id>` | user | Direct messages → `/messages`, `/messages/:partnerId` |  |  |
| 143 | POST | `/student/messages/report/<int:message_id>` | user | Direct messages → `/messages`, `/messages/:partnerId` |  |  |
| 144 | POST | `/student/messages/resources/upload` | user | Direct messages → `/messages`, `/messages/:partnerId` |  |  |
| 145 | GET | `/student/messages/search` | user | Direct messages → `/messages`, `/messages/:partnerId` |  |  |
| 146 | GET | `/student/messages/shared-media/<int:partner_id>` | user | Direct messages → `/messages`, `/messages/:partnerId` |  |  |
| 147 | GET | `/student/messages/shared-media/<int:partner_id>/count` | user | Direct messages → `/messages`, `/messages/:partnerId` |  |  |
| 148 | POST | `/student/messages/unblock/<int:user_id>` | user | Direct messages → `/messages`, `/messages/:partnerId` |  |  |
| 149 | GET | `/student/messages/unread-count` | user | Direct messages → `/messages`, `/messages/:partnerId` |  |  |
| 150 | DELETE | `/student/profile/fcm-token` | user | Notifications & push → `/notifications`, header bell |  |  |
| 151 | POST | `/student/profile/fcm-token` | user | Notifications & push → `/notifications`, header bell |  |  |
| 152 | DELETE | `/student/profile/notifications/<int:notification_id>` | user | Notifications & push → `/notifications`, header bell |  |  |
| 153 | POST | `/student/profile/notifications/<int:notification_id>/mark-read` | user | Notifications & push → `/notifications`, header bell |  |  |
| 154 | GET | `/student/profile/notifications/all` | user | Notifications & push → `/notifications`, header bell |  |  |
| 155 | DELETE | `/student/profile/notifications/delete-all` | user | Notifications & push → `/notifications`, header bell |  |  |
| 156 | POST | `/student/profile/notifications/mark-all-read` | user | Notifications & push → `/notifications`, header bell |  |  |
| 157 | POST | `/student/profile/notifications/settings` | user | Notifications & push → `/notifications`, header bell |  |  |
| 158 | GET | `/student/profile/notifications/unread-count` | user | Notifications & push → `/notifications`, header bell |  |  |
| 159 | GET | `/firebase-messaging-sw.js` | public | Push: service worker → `public/firebase-messaging-sw.js` |  |  |
| 160 | POST | `/student/threads/<int:resource_id>/details` | user | Study threads → `/threads`, `/threads/new`, `/threads/:threadId` | DUP | POST used to read; `GET /threads/<id>` returns the same. |
| 161 | POST | `/student/threads/<int:resource_id>/join` | user | Study threads → `/threads`, `/threads/new`, `/threads/:threadId` |  |  |
| 162 | DELETE | `/student/threads/<int:thread_id>` | user | Study threads → `/threads`, `/threads/new`, `/threads/:threadId` |  |  |
| 163 | GET | `/student/threads/<int:thread_id>` | user | Study threads → `/threads`, `/threads/new`, `/threads/:threadId` |  |  |
| 164 | PATCH | `/student/threads/<int:thread_id>` | user | Study threads → `/threads`, `/threads/new`, `/threads/:threadId` |  |  |
| 165 | POST | `/student/threads/<int:thread_id>/avatar` | user | Study threads → `/threads`, `/threads/new`, `/threads/:threadId` |  |  |
| 166 | POST | `/student/threads/<int:thread_id>/close` | user | Study threads → `/threads`, `/threads/new`, `/threads/:threadId` |  |  |
| 167 | POST | `/student/threads/<int:thread_id>/invite/<int:user_id>` | user | Study threads → `/threads`, `/threads/new`, `/threads/:threadId` |  |  |
| 168 | POST | `/student/threads/<int:thread_id>/leave` | user | Study threads → `/threads`, `/threads/new`, `/threads/:threadId` |  |  |
| 169 | GET | `/student/threads/<int:thread_id>/meeting-notes` | user | Study threads → `/threads`, `/threads/new`, `/threads/:threadId` |  |  |
| 170 | POST | `/student/threads/<int:thread_id>/meeting-notes` | user | Study threads → `/threads`, `/threads/new`, `/threads/:threadId` |  |  |
| 171 | GET | `/student/threads/<int:thread_id>/members` | user | Study threads → `/threads`, `/threads/new`, `/threads/:threadId` |  |  |
| 172 | PATCH | `/student/threads/<int:thread_id>/members/<int:user_id>/role` | user | Study threads → `/threads`, `/threads/new`, `/threads/:threadId` |  |  |
| 173 | POST | `/student/threads/<int:thread_id>/members/add` | user | Study threads → `/threads`, `/threads/new`, `/threads/:threadId` |  |  |
| 174 | GET | `/student/threads/<int:thread_id>/messages` | user | Study threads → `/threads`, `/threads/new`, `/threads/:threadId` |  |  |
| 175 | POST | `/student/threads/<int:thread_id>/messages` | user | Study threads → `/threads`, `/threads/new`, `/threads/:threadId` |  |  |
| 176 | DELETE | `/student/threads/<int:thread_id>/messages/<int:message_id>` | user | Study threads → `/threads`, `/threads/new`, `/threads/:threadId` |  |  |
| 177 | PATCH | `/student/threads/<int:thread_id>/messages/<int:message_id>` | user | Study threads → `/threads`, `/threads/new`, `/threads/:threadId` |  |  |
| 178 | GET | `/student/threads/<int:thread_id>/messages/pinned` | user | Study threads → `/threads`, `/threads/new`, `/threads/:threadId` |  |  |
| 179 | GET | `/student/threads/<int:thread_id>/messages/search` | user | Study threads → `/threads`, `/threads/new`, `/threads/:threadId` |  |  |
| 180 | POST | `/student/threads/<int:thread_id>/messages/upload` | user | Study threads → `/threads`, `/threads/new`, `/threads/:threadId` |  |  |
| 181 | DELETE | `/student/threads/<int:thread_id>/remove/<int:user_id>` | user | Study threads → `/threads`, `/threads/new`, `/threads/:threadId` |  |  |
| 182 | POST | `/student/threads/<int:thread_id>/reopen` | user | Study threads → `/threads`, `/threads/new`, `/threads/:threadId` |  |  |
| 183 | POST | `/student/threads/<int:thread_id>/requests/<int:request_id>/approve` | user | Study threads → `/threads`, `/threads/new`, `/threads/:threadId` |  |  |
| 184 | POST | `/student/threads/<int:thread_id>/requests/<int:request_id>/reject` | user | Study threads → `/threads`, `/threads/new`, `/threads/:threadId` |  |  |
| 185 | GET | `/student/threads/<int:thread_id>/settings` | user | Study threads → `/threads`, `/threads/new`, `/threads/:threadId` |  |  |
| 186 | PATCH | `/student/threads/<int:thread_id>/settings` | user | Study threads → `/threads`, `/threads/new`, `/threads/:threadId` |  |  |
| 187 | GET | `/student/threads/<int:thread_id>/stats` | user | Study threads → `/threads`, `/threads/new`, `/threads/:threadId` |  |  |
| 188 | POST | `/student/threads/<int:thread_id>/transfer-ownership` | user | Study threads → `/threads`, `/threads/new`, `/threads/:threadId` |  |  |
| 189 | POST | `/student/threads/create` | user | Study threads → `/threads`, `/threads/new`, `/threads/:threadId` |  |  |
| 190 | POST | `/student/threads/create-standalone` | user | Study threads → `/threads`, `/threads/new`, `/threads/:threadId` | CHECK | Variant of `create`; confirm the difference with the backend before building two flows. |
| 191 | GET | `/student/threads/departments` | user | Study threads → `/threads`, `/threads/new`, `/threads/:threadId` |  |  |
| 192 | GET | `/student/threads/help/suggestions` | user | Study threads → `/threads`, `/threads/new`, `/threads/:threadId` |  |  |
| 193 | GET | `/student/threads/invites` | user | Study threads → `/threads`, `/threads/new`, `/threads/:threadId` |  |  |
| 194 | POST | `/student/threads/invites/<int:invite_id>/accept` | user | Study threads → `/threads`, `/threads/new`, `/threads/:threadId` |  |  |
| 195 | POST | `/student/threads/invites/<int:invite_id>/decline` | user | Study threads → `/threads`, `/threads/new`, `/threads/:threadId` |  |  |
| 196 | GET | `/student/threads/my-requests` | user | Study threads → `/threads`, `/threads/new`, `/threads/:threadId` |  |  |
| 197 | GET | `/student/threads/my-threads` | user | Study threads → `/threads`, `/threads/new`, `/threads/:threadId` |  |  |
| 198 | GET | `/student/threads/open` | user | Study threads → `/threads`, `/threads/new`, `/threads/:threadId` | CHECK | Returns a thread list under a singular name (`open_thread`); verify shape. |
| 199 | GET | `/student/threads/pending-requests` | user | Study threads → `/threads`, `/threads/new`, `/threads/:threadId` |  |  |
| 200 | GET | `/student/threads/popular` | user | Study threads → `/threads`, `/threads/new`, `/threads/:threadId` |  |  |
| 201 | GET | `/student/threads/recommended` | user | Study threads → `/threads`, `/threads/new`, `/threads/:threadId` |  |  |
| 202 | DELETE | `/student/threads/requests/<int:request_id>/cancel` | user | Study threads → `/threads`, `/threads/new`, `/threads/:threadId` |  |  |
| 203 | GET | `/student/threads/view/<int:thread_id>` | user | Study threads → `/threads`, `/threads/new`, `/threads/:threadId` | PAGE | Jinja page, replaced by SPA `/threads/:threadId`; keep only as a `/student/...` legacy redirect. |
| 204 | GET | `/student/` | user | Study threads (legacy page) → `/threads` | PAGE | Jinja page, replaced by SPA `/threads`; keep only as a `/student/...` legacy redirect. |

#### Agent C — 86 routes

| # | Method | Backend path | Auth | SPA surface | Flag | Note |
|---|---|---|---|---|---|---|
| 205 | GET | `/student/analytics/activity-heatmap` | user | Analytics → `/analytics` |  |  |
| 206 | GET | `/student/analytics/comparison` | user | Analytics → `/analytics` |  |  |
| 207 | GET | `/student/analytics/engagement` | user | Analytics → `/analytics` |  |  |
| 208 | GET | `/student/analytics/export` | user | Analytics → `/analytics` |  |  |
| 209 | GET | `/student/analytics/impact` | user | Analytics → `/analytics` |  |  |
| 210 | GET | `/student/analytics/insights` | user | Analytics → `/analytics` |  |  |
| 211 | GET | `/student/analytics/overview` | user | Analytics → `/analytics` |  |  |
| 212 | GET | `/student/analytics/post/<int:post_id>` | user | Analytics → `/analytics` |  |  |
| 213 | GET | `/student/analytics/weekly-summary` | user | Analytics → `/analytics` |  |  |
| 214 | GET | `/student/badges/<int:badge_id>/details` | user | Badges → `/badges` |  |  |
| 215 | GET | `/student/badges/available` | user | Badges → `/badges` |  |  |
| 216 | POST | `/student/badges/check-all` | user | Badges → `/badges` |  |  |
| 217 | POST | `/student/badges/feature/<int:badge_id>` | user | Badges → `/badges` |  |  |
| 218 | GET | `/student/badges/my-badges` | user | Badges → `/badges` |  |  |
| 219 | GET | `/student/badges/progress` | user | Badges → `/badges` |  |  |
| 220 | GET | `/student/badges/top-earners` | user | Badges → `/badges` |  |  |
| 221 | GET | `/student/badges/user-badges/<int:id>` | user | Badges → `/badges` |  |  |
| 222 | GET | `/student/activity/feed` | user | Homework & activity → `/homework`, `/activity` |  |  |
| 223 | GET | `/student/activity/pulse` | user | Homework & activity → `/homework`, `/activity` |  |  |
| 224 | GET | `/student/assignments` | user | Homework & activity → `/homework`, `/activity` |  |  |
| 225 | POST | `/student/assignments` | user | Homework & activity → `/homework`, `/activity` |  |  |
| 226 | DELETE | `/student/assignments/<int:assignment_id>` | user | Homework & activity → `/homework`, `/activity` |  |  |
| 227 | PUT | `/student/assignments/<int:assignment_id>` | user | Homework & activity → `/homework`, `/activity` |  |  |
| 228 | POST | `/student/assignments/<int:assignment_id>/quick-actions` | user | Homework & activity → `/homework`, `/activity` |  |  |
| 229 | GET | `/student/homework/<int:assignment_id>/helpers` | user | Homework & activity → `/homework`, `/activity` |  |  |
| 230 | POST | `/student/homework/<int:assignment_id>/offer-help` | user | Homework & activity → `/homework`, `/activity` |  |  |
| 231 | GET | `/student/homework/champions` | user | Homework & activity → `/homework`, `/activity` |  |  |
| 232 | GET | `/student/homework/feed` | user | Homework & activity → `/homework`, `/activity` |  |  |
| 233 | GET | `/student/homework/helping` | user | Homework & activity → `/homework`, `/activity` |  |  |
| 234 | GET | `/student/homework/my-help-requests` | user | Homework & activity → `/homework`, `/activity` |  |  |
| 235 | GET | `/student/homework/my-streak` | user | Homework & activity → `/homework`, `/activity` |  |  |
| 236 | GET | `/student/homework/stats` | user | Homework & activity → `/homework`, `/activity` |  |  |
| 237 | GET | `/student/homework/stats/charts` | user | Homework & activity → `/homework`, `/activity` |  |  |
| 238 | GET | `/student/homework/submission/<int:submission_id>` | user | Homework & activity → `/homework`, `/activity` |  |  |
| 239 | DELETE | `/student/homework/submission/<int:submission_id>/cancel` | user | Homework & activity → `/homework`, `/activity` |  |  |
| 240 | POST | `/student/homework/submission/<int:submission_id>/give-feedback` | user | Homework & activity → `/homework`, `/activity` |  |  |
| 241 | POST | `/student/homework/submission/<int:submission_id>/submit-solution` | user | Homework & activity → `/homework`, `/activity` |  |  |
| 242 | GET | `/student/leaderboard/breakdown` | user | Leaderboard → `/leaderboard` |  |  |
| 243 | GET | `/student/leaderboard/connections` | user | Leaderboard → `/leaderboard` |  |  |
| 244 | GET | `/student/leaderboard/department` | user | Leaderboard → `/leaderboard` |  |  |
| 245 | GET | `/student/leaderboard/filters` | user | Leaderboard → `/leaderboard` |  |  |
| 246 | GET | `/student/leaderboard/global` | user | Leaderboard → `/leaderboard` |  |  |
| 247 | GET | `/student/leaderboard/me` | user | Leaderboard → `/leaderboard` |  |  |
| 248 | GET | `/student/leaderboard/nearby` | user | Leaderboard → `/leaderboard` |  |  |
| 249 | GET | `/student/leaderboard/rank-history` | user | Leaderboard → `/leaderboard` |  |  |
| 250 | GET | `/student/leaderboard/rising` | user | Leaderboard → `/leaderboard` | DUP | Overlaps `/student/reputation/rising-stars`; pick one in the UI. |
| 251 | GET | `/student/leaderboard/stats` | user | Leaderboard → `/leaderboard` |  |  |
| 252 | GET | `/student/learnora/` | user | Learnora → `/learnora`, `/learnora/:conversationId` | PAGE | Jinja page, replaced by SPA `/learnora`; keep only as a `/student/...` legacy redirect. |
| 253 | POST | `/student/learnora/api/chat` | user | Learnora → `/learnora`, `/learnora/:conversationId` |  |  |
| 254 | POST | `/student/learnora/api/chat/reset-title` | user | Learnora → `/learnora`, `/learnora/:conversationId` |  |  |
| 255 | DELETE | `/student/learnora/api/conversation/<int:conversation_id>` | user | Learnora → `/learnora`, `/learnora/:conversationId` |  |  |
| 256 | POST | `/student/learnora/api/conversation/<int:conversation_id>/clear` | user | Learnora → `/learnora`, `/learnora/:conversationId` |  |  |
| 257 | PUT | `/student/learnora/api/conversation/<int:conversation_id>/title` | user | Learnora → `/learnora`, `/learnora/:conversationId` |  |  |
| 258 | GET | `/student/learnora/api/conversation/list` | user | Learnora → `/learnora`, `/learnora/:conversationId` |  |  |
| 259 | POST | `/student/learnora/api/conversation/new` | user | Learnora → `/learnora`, `/learnora/:conversationId` |  |  |
| 260 | GET | `/student/learnora/api/conversations/<int:conversation_id>` | user | Learnora → `/learnora`, `/learnora/:conversationId` |  |  |
| 261 | GET | `/student/learnora/api/stats` | public | Learnora → `/learnora`, `/learnora/:conversationId` |  |  |
| 262 | POST | `/student/learnora/api/upload/attachment` | user | Learnora → `/learnora`, `/learnora/:conversationId` |  |  |
| 263 | GET | `/student/profile/<username>` | user | Profile & settings → `/u/:username`, `/profile`, `/settings` |  |  |
| 264 | GET | `/student/profile/academic-info` | user | Profile & settings → `/u/:username`, `/profile`, `/settings` |  |  |
| 265 | PUT | `/student/profile/academic-info` | user | Profile & settings → `/u/:username`, `/profile`, `/settings` |  |  |
| 266 | DELETE | `/student/profile/avatar` | user | Profile & settings → `/u/:username`, `/profile`, `/settings` |  |  |
| 267 | POST | `/student/profile/avatar/upload` | user | Profile & settings → `/u/:username`, `/profile`, `/settings` |  |  |
| 268 | GET | `/student/profile/homepage` | public | Profile & settings → `/u/:username`, `/profile`, `/settings` | PAGE | Jinja page, replaced by SPA `/`; keep only as a `/student/...` legacy redirect. |
| 269 | DELETE | `/student/profile/learning-goals` | user | Profile & settings → `/u/:username`, `/profile`, `/settings` |  |  |
| 270 | POST | `/student/profile/learning-goals` | user | Profile & settings → `/u/:username`, `/profile`, `/settings` |  |  |
| 271 | GET | `/student/profile/me` | public | Profile & settings → `/u/:username`, `/profile`, `/settings` | PAGE | Jinja page, replaced by SPA `/profile`; keep only as a `/student/...` legacy redirect. |
| 272 | GET | `/student/profile/me/data` | user | Profile & settings → `/u/:username`, `/profile`, `/settings` | CHECK | Profile payload for the signed-in user; overlaps `/student/users/me`. |
| 273 | GET | `/student/profile/my-posts` | user | Profile & settings → `/u/:username`, `/profile`, `/settings` | DUP | Duplicate of `/student/posts/my-posts`; use the posts one. |
| 274 | GET | `/student/profile/my-stats` | user | Profile & settings → `/u/:username`, `/profile`, `/settings` |  |  |
| 275 | POST | `/student/profile/pin-post/<int:post_id>` | user | Profile & settings → `/u/:username`, `/profile`, `/settings` |  |  |
| 276 | DELETE | `/student/profile/skills` | user | Profile & settings → `/u/:username`, `/profile`, `/settings` |  |  |
| 277 | POST | `/student/profile/skills` | user | Profile & settings → `/u/:username`, `/profile`, `/settings` |  |  |
| 278 | GET | `/student/profile/study-schedule` | user | Profile & settings → `/u/:username`, `/profile`, `/settings` |  |  |
| 279 | POST | `/student/profile/study-schedule` | user | Profile & settings → `/u/:username`, `/profile`, `/settings` |  |  |
| 280 | POST | `/student/profile/unpin-post/<int:post_id>` | user | Profile & settings → `/u/:username`, `/profile`, `/settings` |  |  |
| 281 | PATCH | `/student/profile/update` | user | Profile & settings → `/u/:username`, `/profile`, `/settings` |  |  |
| 282 | GET | `/student/profile/view/<username>` | public | Profile & settings → `/u/:username`, `/profile`, `/settings` | PAGE | Jinja page, replaced by SPA `/u/:username`; keep only as a `/student/...` legacy redirect. |
| 283 | GET | `/student/profile/visibility-settings` | user | Profile & settings → `/u/:username`, `/profile`, `/settings` | CHECK | Same path serves GET and POST; use both. |
| 284 | POST | `/student/profile/visibility-settings` | user | Profile & settings → `/u/:username`, `/profile`, `/settings` | CHECK | Same path serves GET and POST; use both. |
| 285 | GET | `/student/skills/popular` | user | Profile & settings → `/u/:username`, `/profile`, `/settings` |  |  |
| 286 | GET | `/student/reputation/history` | user | Reputation → `/reputation` |  |  |
| 287 | GET | `/student/reputation/levels` | public | Reputation → `/reputation` |  |  |
| 288 | GET | `/student/reputation/me` | user | Reputation → `/reputation` |  |  |
| 289 | GET | `/student/reputation/rising-stars` | user | Reputation → `/reputation` |  |  |
| 290 | GET | `/student/reputation/stats` | user | Reputation → `/reputation` |  |  |

#### None (out of scope) — 13 routes

| # | Method | Backend path | Auth | SPA surface | Flag | Note |
|---|---|---|---|---|---|---|
| 291 | GET | `/admin` | staff | Admin (server-rendered, out of scope) → — | SERVER | Server-rendered HTML; stays on the API origin. |
| 292 | GET | `/admin/ai-providers` | admin | Admin (server-rendered, out of scope) → — |  |  |
| 293 | GET | `/admin/health` | admin | Admin (server-rendered, out of scope) → — |  |  |
| 294 | GET | `/admin/moderation/reports` | moderator | Admin (server-rendered, out of scope) → — |  |  |
| 295 | POST | `/admin/moderation/reports/<report_type>/<int:report_id>/resolve` | moderator | Admin (server-rendered, out of scope) → — |  |  |
| 296 | POST | `/admin/moderation/warnings` | moderator | Admin (server-rendered, out of scope) → — |  |  |
| 297 | GET | `/admin/moderation/warnings/<int:user_id>` | moderator | Admin (server-rendered, out of scope) → — |  |  |
| 298 | POST | `/admin/reconciliation/run` | admin | Admin (server-rendered, out of scope) → — |  |  |
| 299 | GET | `/admin/scheduler` | admin | Admin (server-rendered, out of scope) → — |  |  |
| 300 | POST | `/student/leaderboard/snapshot` | admin | Admin job (staff) → — | STAFF | Admin-only; no student UI. |
| 301 | GET | `/health` | public | Infrastructure → — |  |  |
| 302 | GET | `/robots.txt` | public | Infrastructure → — |  |  |
| 303 | POST | `/api/track-visit` | public | Landing analytics → — | OBSOLETE | Landing-page hit counter; the SPA has no landing page. |


---

## 13. Integration checklist

Run it per feature before its last PR, and once for the whole app when the three branches are merged.

**Per feature**

- [ ] `npm run check` passes (typecheck, lint, tests, build).
- [ ] Every route in the owner's table is either built, or listed in the PR as "not built" with the reason (duplicate, no UI needed, missing backend contract).
- [ ] Every page: loading, error (with retry), empty, populated; title set; lazy; keyboard-operable; no horizontal scroll at 390 px; checked in light and dark.
- [ ] No raw `fetch`/XHR/Axios, no `/api` prefix typed by hand, no hex colours, no gradients, no new dependency.
- [ ] Mutations: success feedback, failure feedback, double-submit prevented, cache invalidated or optimistically updated.
- [ ] Legacy redirects declared and tested (the table in your contract).
- [ ] Nav items inside your order band; badges via `useBadge`, not polling when a socket event exists.
- [ ] `public.ts` exports exist with the documented signatures.
- [ ] Backend gaps written to `docs/handoff/<agent>-backend-gaps.md`.

**Whole app, after merging A + B + C**

- [ ] `npm run check` on the merged branch; no duplicate route or nav id (the registry test fails loudly if there is one).
- [ ] Visitor journey: `/` → `/login` → register → email link → verify → complete registration → onboarding → feed, on a real backend with mail configured (or the verification token read from the database).
- [ ] Google sign-in end to end on a deployed preview (the redirect URI is registered with Google).
- [ ] Forgot-password email link opens the reset page and signs the user in afterwards.
- [ ] Session: reload, two tabs, sign out in one tab signs out the other, expired access token refreshes silently, a revoked refresh token lands on `/login?reason=expired`.
- [ ] Realtime: DM and thread messages arrive live, typing and presence work, the unread badge and bell update, reconnect resyncs.
- [ ] Uploads and streams on a deployed preview: avatar, post attachment, DM attachment, Learnora streaming and Stop (this is the direct-to-Railway path, so it needs the real CORS configuration).
- [ ] Notification, email and push links (`/student/posts/view/…` and friends) all land on the right SPA page.
- [ ] Cross-feature widgets: `ConnectButton` on a post card and on a profile reflect the same state after a change in either place.
- [ ] Mobile (390 px) walk-through of every nav destination; the bottom bar and drawer agree.
- [ ] Accessibility pass with a screen reader on sign-in, the feed, a thread and a form.
- [ ] Production CSP: load every page from a production build and confirm no console CSP violations (a violation means a feature loaded something from an origin the policy does not allow; the fix is a central change to `vercel.ts`).

---

## 14. Known dependencies and unresolved issues

### 14.1 Blocking nothing, but decide soon

| # | Issue | Detail and recommendation |
|---|---|---|
| 1 | **Admin and moderation UI** | Not rebuilt (9 routes). Staff use the server-rendered panel on the Railway origin. A fourth, later agent can build it behind `RequirePermission`; it needs no foundation changes. |
| 2 | **Marketing pages** | `GET /`, `/student/features`, `/student/demo` are Jinja pages. The SPA sends visitors to `/login`. A public landing page is a product decision. |
| 3 | **Missing backend contracts** | No endpoint exists for: changing a password while signed in, changing the email address, deleting the account, or reading notification preferences (only `POST /student/profile/notifications/settings` exists; check whether `GET /student/profile/me/data` returns the current values). Agent C's settings screens must hide these controls and report the gaps. |
| 4 | **Duplicate and overlapping endpoints** | See the `DUP` and `CHECK` rows. Build one UI per concept. The lead should ask the backend owner which of each pair to keep. |
| 5 | **`/onboarding` meaning** | Two different things are called onboarding in the backend. `GET/POST /student/onboard/<email>` is the Google first-sign-in path (pick a username and password): it maps to `/complete-registration`. `connections/onboarding/*` is the post-registration "connect with these people" step: it is `/onboarding`. Agent A should confirm the Google path against `student/auth.py` (`onboard`, `google_temp_info`, `clear-session`) with a real Google account; it was not exercised. |
| 6 | **Response types are hand-written** | There is no generated client. Agents type payloads from the code. A later step can generate types from `openapi.yml` once the spec has been checked against the code. |
| 7 | **Charts** | No chart library is installed. Agent C draws simple SVG/CSS charts; adding a library is a central decision. |
| 8 | **Rich text** | Check how the legacy UI renders post and comment bodies before choosing a format. If the composer needs a rich editor, raise a central change; do not add one inside a feature. |

### 14.2 Deployment risks to verify on the first real deploy

(Detail in the deployment document.)

1. **Client IP behind Vercel → Railway.** Pre-auth rate limits (login, register, password reset) are keyed per IP. Behind two proxies the backend may see Vercel's address for everyone unless `TRUSTED_PROXY_COUNT` matches the real forwarding chain. This was not testable offline. Set it after inspecting the headers on a real request; until then a single abusive client can exhaust a shared budget, or conversely limits may be too lax.
2. **Cookies on `*.vercel.app` through the rewrite.** Designed and tested against Vite's proxy, which behaves the same way, but Vercel's rewrite has not been exercised from a real browser.
3. **CORS preflight for direct calls** (uploads, SSE, socket handshake). `CORS_ALLOWED_ORIGINS` on Railway must contain the exact Vercel origin of each deployment you use, **including preview deployment URLs** if you test uploads and streams on previews.
4. **Preview deployments** get new URLs. The CSP `connect-src`, CORS list and (for Google) the OAuth redirect URI are per origin. Plan to test previews with proxied features only, or maintain a stable "staging" Vercel domain.
5. **Single-process backend.** `start-all.py` runs web, worker and scheduler together on Werkzeug's dev server. It works for early traffic; split web, worker and scheduler into separate Railway services with a production WSGI server before real load.
6. **Upload size.** The backend caps requests at 16 MB although some routes advertise 25 or 50 MB. Feature agents should enforce 16 MB in the UI (`formatBytes` for the message) until the backend reconciles.

### 14.3 Things deliberately left to agents

- Individual response and request types.
- Feature-private components, hooks and tests.
- The visual design of each screen within the tokens. If two agents need the same new component, one builds it in its feature and the other waits for the central promotion rather than duplicating it.
