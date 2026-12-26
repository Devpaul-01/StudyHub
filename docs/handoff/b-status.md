# Agent B status: Collaboration & Messaging

Branch: `feat/studyhub-agent-b-collaboration`. Everything below is pushed there. The backend gaps
have since been closed (see `b-backend-gaps.md`), which includes a database migration.

## Built

| Surface | Route | Notes |
|---|---|---|
| Connections | `/connections` (`?tab=connections\|online\|requests\|suggestions\|blocked`) | paged lists, accept/decline/cancel, remove, block/unblock, private notes, suggestions |
| Help requests | `/connections/help/:requestId` + Ask / Find dialogs | live "volunteer joined" |
| Direct messages | `/messages`, `/messages/:partnerId` | optimistic send + retry, attachments, reactions, read receipts, typing, delete, report, search, shared media, clear, block |
| Notifications | `/notifications`, `/notifications/settings`, header bell | filters, mark read, delete, push opt-in |
| Push | `public/firebase-messaging-sw.js`, settings card, prompt | Firebase SDK loaded from Google's CDN (no npm dependency) |
| Study threads | `/threads`, `/threads/new`, `/threads/:threadId`, `/threads/:threadId/settings` | discover, invites, requests, live room, pins, members, search, meeting notes, owner settings |
| Shared exports | `connections/public.ts`: `ConnectButton`, `useUnreadCounts`, `useInvalidateConnections`; `messages/public.ts`: `MessageButton`, `useUnreadMessageCount`; `notifications/public.ts`: `useUnreadNotificationCount` | |
| Legacy redirects | `/student/connections/help/:requestId`, `/student/`, `/student/threads/view/:threadId` | tested through the real registry |

## Central changes (all in this branch, per the lead's instruction)

- `src/lib/use-on-reconnect.ts`: refetch after a socket drop (not on first connect).
- `src/test/setup.ts`: jsdom polyfills Radix needs (`scrollIntoView`, pointer capture, `ResizeObserver`).
- `src/core/config/env.ts`, `.env.example`, deployment doc: optional `VITE_FIREBASE_*`.
- `vercel.ts`: CSP allows `https://www.gstatic.com` scripts and Firebase's three registration hosts;
  `Cache-Control: no-cache` for the push service worker. **This loosens `script-src` for one Google host.**

## Not built, with reason

| Route(s) | Why |
|---|---|
| connections `<id>/details`, `available-now`, `mutuals/discover`, `online/count`, `online/department`, `unseen/sent` | No UI surface defined by the plan; the online tab covers presence |
| connections `overview/<id>` (SSE compatibility) | Needs a streaming UI design; `api.stream` is ready |
| connections `settings` (`enable_sound`) | No screen consumes it |
| connections `mutual`, `search`, `suggestions/flat` | DUP in the plan |
| connections `onboarding/*` | Agent A (`/onboarding`) |
| messages `<id>/mark-read` | Covered by `mark-all-read` |
| messages `block` / `unblock` | DUP: the server delegates to the connections helper. Block is offered from a conversation; unblocking lives on Connections → Blocked |
| threads `invite/<user_id>` | Covered by `members/add` ("Add people") |
| threads `POST messages` | The socket path is used; no REST fallback needed |
| threads `stats`, `departments`, `help/suggestions` | No UI surface in the plan |
| threads `POST <id>/details`, `search/threads*` | DUP / owned by search |
| Learnora actions inside a room (`request_ai_response`, `thread_ai_action`) | Belongs with the AI feature; AI replies already render in the room |

## Verified how

- **Real backend:** every REST read payload used here (conversations, history, unread count,
  notifications, connections lists, threads lists, thread detail, chat, members, settings) was
  fetched from the real Flask app (the backend's own SQLite/fakeredis integration harness) and
  matches the TypeScript types. DM socket events (`new_message`, `message_sent`, typing, reactions,
  `messages_read`, delete, `online_statuses`) were captured the same way and match.
- **Source only:** thread-room socket events, `thread_list_update`, notification link shapes, push
  payloads.
- **MSW + fake socket tests:** everything else.
- **Not run by anyone yet:** a browser (390 px layout, light/dark), real Firebase push, direct uploads
  against production CORS, a real reconnect against a live server.
