# Brdysch — collaborative whiteboard

Miro-style infinite board, TypeScript end-to-end, self-hosted single process. Share a board by invite link, work together live and run interactive widgets right on the canvas.

## What it does

- **Infinite canvas** — pan/zoom 10 %–400 % (wheel, ctrl+wheel, `+`/`-`/`0`, Fit), 8 px snap with `Alt` override, marquee/shift select, multi-move, 8-handle resize, z-order, copy/paste/duplicate.
- **Elements** — sticky, text, rect/ellipse/triangle/diamond, arrow, freehand, image, audio, video. Paste a screenshot or copied image straight from the system clipboard (Ctrl/Cmd+V) and it uploads and lands centred under the cursor.
- **Audio/video** — upload (≤200 MB) or record in-browser (mic / webcam). Native controls; starting one media element pauses the rest.
- **Interactive widgets** — multiple-choice quiz, flashcards, spinning wheel, matching pairs, word scramble, fill the gaps, countdown timer. Widgets are live as soon as they are placed (no Start button); every participant, teachers included, uses the same inline view, while reset/edits are teacher-only and state changes run server-side.
- **Board management** — board settings (bottom of the left toolbar) and the kebab menu on each `/boards` card offer Duplicate (creates `<Board name> Copy <n>` with copied elements and uploads, shows a toast linking to the copy) and Delete (confirmation; the board is soft-deleted via `boards.deleted_at` and disappears from lists and access without losing its rows or files). The New board dialog can also create a board and open an import immediately.
- **Sharing** — the teacher invites by email (account must exist) or by link with role + expiry; roles `teacher` / `student` (everyone edits the board; quiz/activity markup and controls stay teacher-only); live role change and instant revocation; email+password login and Google sign-in (OAuth2 code flow with PKCE, identities in `user_identities`).
- **Live collaboration** — element changes, cursors, selections, presence, reconnect resync from the board `rev`. Server-authoritative last-write-wins.
- **Text fonts** — six bundled open-source fonts (Inter, EB Garamond, IBM Plex Mono, Oswald, Caveat, Dela Gothic One; SIL OFL 1.1, license texts under `/licenses/`) are available for text and sticky elements from the inspector or the canvas text-editor toolbar, stored per element. On import, known families map directly; fonts the app does not bundle (e.g. Neue Haas Unica) are listed in the import dialog so you can pick a replacement before importing.
- **Text fonts** — six bundled open-source fonts (Inter, EB Garamond, IBM Plex Mono, Oswald, Caveat, Dela Gothic One; SIL OFL 1.1, license texts under `/licenses/`) are available for text and sticky elements from the inspector or the canvas text-editor toolbar, stored per element. On import, known families map directly; fonts the app does not bundle (e.g. Neue Haas Unica) are listed in the import dialog so you can pick a replacement before importing.
- **Board import** — the board-settings button at the bottom of the left toolbar opens **Import**, with Miro, UniDraw and BPMN 2.0 formats. BPMN is standard `.bpmn` XML (nodes → shapes, labels → text, flows → arrows; sample in `examples/bpmn/order-process.bpmn`). UniDraw reads `.unidraw` JSON exports and copied `unidraw-data-v2` elements. Miro has no readable board export (`.rtb` backups encrypt the canvas on Miro's servers); import the copied `miro-data-v1` clipboard content instead. Every import finishes with a summary plus notes on what was simplified or skipped.
- **Account settings** — change avatar (stored in RustFS, visible only to board peers), display name, email (confirmed by a code sent to the new address), password (signs out other sessions) or delete the account (owned boards and their uploads are removed).

## Quick start

```bash
pnpm install
pnpm run seed      # demo users, board, all 6 widgets, invite link
pnpm run dev       # API on :3000, web on :5173 (proxies /api, /socket.io, /uploads)
```

Uploads require an S3-compatible store (RustFS) on `localhost:9000` — easiest via `docker compose up -d rustfs db` (or point `S3_*` at any S3-compatible endpoint); tests use it too. Open http://localhost:5173 and log in with a seeded account.

| Account | Password | Role on the demo board |
|---|---|---|
| `teacher@example.com` | `teach1234` | teacher |
| `student@example.com` | `learn1234` | student |
| `student2@example.com` | `learn1234` | student |

`pnpm run seed` prints a fresh invite URL (`/invite/<token>`, student, 50 uses) on every run.

Production: `pnpm run build && pnpm start` → single process on `:3000` serving the API, socket, membership-gated uploads (streamed from RustFS) and the built client (SPA fallback for deep links). Uploads need a running S3-compatible store: `docker compose up rustfs db` locally, or set `S3_*` to any S3-compatible endpoint.

## Scripts

| Script | Purpose |
|---|---|
| `pnpm run dev` | `concurrently` API watcher + Vite |
| `pnpm run dev:server` / `dev:web` | individual halves |
| `pnpm run build` | Vite build → `dist/client` |
| `pnpm start` | production server (serves `dist/client`) |
| `pnpm run seed` | idempotent demo data |
| `pnpm test` | vitest (258 tests) |
| `pnpm run typecheck` | `tsc` for client and server projects |
| `pnpm run db:migrate` | Apply pending SQL migrations (`server/db/migrations`) |
| `pnpm run db:reset` | drop and recreate the schema in the current database |
| `pnpm run uploads:migrate` | copy legacy `data/uploads` blobs into object storage, then remove the local copies |

`tsx` CLI is not usable in the restricted sandbox this project was built in (it needs a unix socket for its IPC); the scripts therefore use `node --import tsx`, which works everywhere. `.env` is loaded with `node --env-file-if-exists`.

## Configuration

Copy `.env.example` → `.env`.

| Var | Default | Notes |
|---|---|---|
| `PORT` | `3000` | API/socket/static port |
| `DATABASE_URL` | `postgres://postgres:postgres@localhost:5432/brdysch` | PostgreSQL connection string |
| `S3_ENDPOINT` | `http://localhost:9000` | S3-compatible object storage (RustFS) endpoint for uploads |
| `S3_REGION` | `us-east-1` | S3 signing region |
| `S3_BUCKET` | `brdysch-uploads` | uploads bucket, created on first boot if missing |
| `S3_ACCESS_KEY` / `S3_SECRET_KEY` | `rustfsadmin` / `rustfsadmin` | RustFS credentials (change in production) |
| `S3_FORCE_PATH_STYLE` | `true` | path-style addressing (required by RustFS/MinIO) |
| `SMTP_HOST` | empty | SMTP server for confirmation codes; empty = codes are printed to the server log in dev |
| `SMTP_PORT` | `587` | SMTP port (Brevo: 587, Gmail: 587 or 465) |
| `SMTP_SECURE` | `true` only for port 465 | implicit TLS (`false` = STARTTLS) |
| `SMTP_USER` / `SMTP_PASS` | empty | SMTP login and password/key (Brevo: SMTP login + SMTP key) |
| `SMTP_FROM` | `Brdysch <no-reply@brdysch.local>` | sender address; must be verified with the SMTP provider |
| `SMTP_REQUIRE_TLS` | `true` | STARTTLS required on non-secure ports; `false` only for a local mail catcher |
| `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET` | empty | Google OAuth client; empty client id hides the Google button (`GET /api/auth/providers`) |
| `GOOGLE_REDIRECT_URI` | derived | callback override; by default `<scheme>://<Host>/api/auth/google/callback` (scheme from `COOKIE_SECURE`) |
| `COOKIE_SECURE` | `true` in production, else `false` | session cookie `Secure` flag |
| `SESSION_TTL_DAYS` | `30` | sliding renewal when <15 days remain |
| `NODE_ENV` | `development` | `production` also enables the SPA fallback |

## Stack

| Layer | Choice |
|---|---|
| Client | React 19, Vite 6, Zustand, React Router 7, Tailwind CSS v4, lucide-react |
| Canvas | hand-rolled DOM transform layer (`translate(tx,ty) scale(k)`), pointer events, no canvas library |
| Realtime | Socket.IO (server + client), rooms `board:<id>` |
| Server | Fastify 5 (`@fastify/cookie`, `@fastify/multipart`, `@fastify/static`) + `@aws-sdk/client-s3` |
| Storage | S3-compatible object storage — RustFS (`rustfs/rustfs:1.1.0`), uploads streamed there; served only through the membership-gated `/uploads/:filename` route |
| DB | PostgreSQL via `pg` (connection pool), schema applied at boot |
| Auth | `node:crypto` scrypt + opaque session tokens (sha256 at rest), cookie `sid` |

## Layout

```
client/            React app
  canvas/          viewport container, pointer gestures, selection/marquee overlays
  elements/        one view per element kind + text editor
  widgets/         widget views, frame, picker
  chrome/          top bar, toolbar, inspector, share dialog, presence, zoom
  media/           upload dialog + recorder
  store/           board, viewport, presence, auth, ui (Zustand)
  api/             typed REST client
  realtime/        socket instance, emit helpers, useBoardSocket
  pages/           /login /register /boards /b/:id /invite/:token
server/
  routes/          REST endpoints
  services/        business logic shared by REST + socket
  realtime/        socket.io wiring, transport-agnostic handlers, presence registry
  db/              schema + one module per table
  auth/            password hashing, sessions
shared/            types, socket contracts, canvas math, element helpers, widget logic, permissions
scripts/seed.ts    demo data
architecture.md    full design spec (decisions, schemas, protocols, acceptance checklists)
```

`shared/` is the contract between client and server: element union, REST/socket payload types, permission matrix, canvas math, widget state machine and scoring. Pure modules — no React, no Node APIs — so both sides and vitest import them directly.

## Data model

`users`, `sessions`, `boards`, `board_members`, `invites`, `elements`, `uploads`, `widget_responses`, `email_verification_codes`, `email_change_codes`, `user_identities`.

- `boards.rev` is a monotonic per-board counter; every accepted mutation bumps it and stamps the row.
- Deletes are **tombstones** (`elements.deleted = 1`) so reconnect deltas include them; live reads filter them out.
- `elements.data` is JSON, shallow-merged on patch, capped at 128 KB.
- Board cap 2 000 elements (`413 board_full`).
- `widget_responses` keyed `(element_id, user_id, round)`; `round` only advances for matching.

## HTTP API

Base `/api`. Errors: `{ error: { code, message } }` with `ApiErrorCode` from `shared/types.ts`. Auth is the `sid` cookie; non-GET requests are Origin-checked (same `Host`), JSON bodies only.

| Method & path | Purpose |
|---|---|
| `GET /health` | liveness |
| `POST /auth/register`, `POST /auth/login`, `POST /auth/logout`, `GET /auth/me` | session lifecycle (rate limited 10 failures / 15 min); registration emails a code and does not sign in until it is confirmed |
| `POST /auth/verify-email`, `POST /auth/resend-verification` | confirm the 6-digit email code (15 min TTL, 5 attempts) and resend it |
| `GET/POST /boards`, `GET/PATCH/DELETE /boards/:id` | board CRUD (rename/delete teacher-only) |
| `GET /boards/:id/elements`, `POST /boards/:id/elements/batch` | snapshot + multi-create (≤100) |
| `GET/POST /boards/:id/members`, `PATCH/DELETE /boards/:id/members/:userId` | membership (teacher-only) |
| `POST/GET /boards/:id/invites`, `DELETE /boards/:id/invites/:inviteId` | invite links |
| `GET /invites/:token`, `POST /invites/:token/accept` | public preview + accept |
| `POST /boards/:id/uploads` | multipart `file` + `kind` + optional `durationMs` |
| `GET /uploads/:filename` | membership-gated blob (Range supported, immutable cache) |
| `PATCH /account`, `POST/DELETE /account/avatar` | display name; avatar (multipart image ≤5 MB, stored in object storage) |
| `POST /account/email`, `POST /account/email/confirm` | request a code for a new address, then confirm it |
| `POST /account/password`, `DELETE /account` | password change (revokes other sessions), account deletion |
| `GET /avatars/:userId` | avatar bytes, visible to the owner and users sharing a board |
| `GET/POST /boards/:id/widgets/:elementId/responses` | private answers + aggregate |

Status codes follow the spec: `401/403/404/409/410/413/415/429`. Invite failures distinguish `invite_invalid` (404) from `invite_expired|revoked|exhausted` (410).

## Socket protocol

Path `/socket.io`, cookie-authenticated handshake, room per board.

Client → server: `board.join {boardId, sinceRev?}`, `board.leave`, `element.create`, `element.update`, `element.delete`, `cursor.move`, `selection.set`, `widget.control`, `widget.respond` — mutating events ack with `MutAck`.

Server → client: `element.created/updated/deleted`, `widget.aggregate`, `presence.join/leave/cursor/selection`, `board.role_changed`, `board.access_revoked`, `board.renamed`.

- `board.join` without `sinceRev` → `mode: 'snapshot'`; with a rev ≤ board rev → `'delta'` (tombstones included). Rejoining the same board without a rev returns a cheap delta instead of re-serialising every element.
- Writes are last-write-wins: the server applies every patch, bumps `version`, reports `rebased: true` when `baseVersion` was stale, and broadcasts the authoritative element.
- Role is re-read from `board_members` on every mutating event; demotion/removal takes effect on the next event, and revocation disconnects the socket.

## Permissions

| Action | teacher | student |
|---|---|---|---|
| read board | ✅ | ✅ | ✅ |
| rename / delete / share / manage members & invites | ✅ | – | – |
| create / update / delete elements, upload, control widgets | ✅ | ✅ | – |
| answer widgets | – | ✅ | ✅ |

`can(role, action)` in `shared/permissions.ts` is the single source; the server enforces it, the UI uses it to hide/disable.

## Widgets

| Widget | Teacher | Student |
|---|---|---|
| Quiz | prev / next arrows, reset, question editor | inline choices: the picked wrong choice turns red while the correct choice turns green, then a **Next question** button that advances the shared question cursor (the teacher arrows follow the current question); **Score: s/m** is always shown in the widget footer, with a green custom tick once all questions are answered; reset returns to the first question and clears all answers |
| Flashcards | next / prev / shuffle, card editor | click the card to flip it (shared live) |
| Wheel | spin (server picks the segment, deterministic rotation), segment editor | sees the same result |
| Matching | shuffle / reset, pair editor | inline click-to-pair; selecting a left item highlights only that item, a correct pair turns green (both sides) and locks, a wrong pair flashes red for 1 s and stays open; **Score: solved/total** sits in the widget footer |
| Word scramble | next / reset, prompt+answer editor | inline tiles or typing, Enter checks it and advances automatically; **Score: s/m** in the widget footer |
| Fill the gaps | reset, `She ___(goes) to school` template editor | shared live blanks visible to teacher and students; Enter checks the blank (green/red), wrong answers raise a 3 s hint showing just the correct answer (scaled with the board zoom) that reappears on hover; **Score: s/m** in the widget footer; template answers never reach students |

**Text editing** is WYSIWYG: double-click a text or sticky to edit in place — bold/italic/underline/strike and text colour apply immediately (no `**` markers in the text). Styles and per-run colours are stored as character-range `marks` on the element (`{text, marks}`), so every client renders the same runs; older markdown content is converted on read. Colour pickers across the Inspector (fills, strokes, text) show a custom colour input plus the **last 6 colours used**, remembered in `localStorage` (`client/store/colorHistory.ts`).
| Timer | start / pause / reset, duration 5–3600 s | shared countdown from `endsAt` + clock offset |

Any element can be **locked** by a teacher (Inspector → Visibility). Locked fragments render blurred with a "Locked" cover and are read-only for students; the server redacts their data before it reaches a student socket or REST response, so a locked answer is not merely hidden by CSS. Fill-the-gaps template answers are stripped the same way.

Answer checks are immediate: `widget.respond` returns a per-answer `verdict` (`score/maxScore/details`), so the student sees right/wrong highlights, moves to the next question and gets results without waiting for the teacher. Audio/video elements share playback state (`data.playback: {playing, positionMs, startedAt}`) — when the teacher plays, pauses or seeks, every client follows using the server clock.

Widget state lives in `element.data` and is mutated only on the server (`applyWidgetAction`), so late joiners land in the same state; timers/wheel use absolute server timestamps, not client counters. Per-kind `data` is validated on write (`validateWidgetData`), and response payloads are validated before scoring — malformed data can no longer be persisted or crash clients.

## Security posture

- Email confirmation: registration requires a 6-digit code emailed via SMTP; only a per-user sha256 hash is stored, codes expire in 15 min, 5 guesses max, resend cooldown 60 s, resend always answers 204 so accounts cannot be enumerated.
- Passwords: scrypt (N=16384, r=8, p=1), 16-byte salt, `timingSafeEqual`.
- Sessions: 32-byte opaque token, sha256 at rest, `httpOnly` + `SameSite=Lax` + `Secure` in production, immediate revocation on logout, expired rows swept on boot and every 6 h.
- CSRF: `SameSite=Lax` + JSON-only bodies + `Origin` must equal the request `Host` (no proxy headers trusted).
- Rate limiting: 10 failures / 15 min per email + socket address (proxy headers are not trusted, so `X-Forwarded-For` rotation does not bypass it).
- Uploads: mime allowlist drives the stored extension (never the client filename), 200 MB cap enforced while streaming to S3-compatible storage (RustFS) under `boards/<boardId>/<filename>`. The server authorizes every read against the board membership (cookie session, non-members get 404), forwards Range for video seeking, and removes every object under the board prefix when the board is deleted. Blobs are private to the bucket: nothing is publicly accessible. The frontend uses the cookie-authenticated `/uploads/:filename` route (a proxied rewrite of the bucket path would break auth and Range).
- Authz: every route and socket handler resolves the role from the DB; cross-board ids return `404`; element ids are charset-validated. Avatars are stored under `avatars/<userId>/` and served only to the owner and users who share a board with them.
- Account deletion removes owned boards (with their objects) and the user's avatar; boards the user only joined stay, with content reassigned to each board owner.
- Error responses never leak internals (`internal_error` → "Something went wrong").

Not hardened for hostile internet exposure as-is: no TLS termination (put it behind a reverse proxy), no password reset, no account lockout beyond the IP/email rate limit.

## Verification status

- `pnpm run typecheck` clean (client + server projects).
- `pnpm test` — 258 tests across 22 files: canvas math, element helpers, permissions matrix, invite rules, widget state machine/scoring/validation, board store (optimistic + rollback + rev), socket handlers (join/delta/LWW/forbidden/revocation), REST integration via `app.inject()` (auth, boards, members, invites, uploads gating, rate limiting, widget responses).
- `pnpm run build` produces `dist/client` (~508 kB JS, ~36 kB CSS).
- **Not exercised in a browser**: the build sandbox forbids TCP binds, so the UI was never clicked through. Run `pnpm run dev` and walk the feature list before relying on it.

## Known limitations / next steps

- No undo/redo, no comments, no rotation, no grouping, no board export.
- Last-write-wins, not CRDT: simultaneous edits of the same element resolve to the later write.
- Horizontal scaling: set `REDIS_URL` (Redis/Valkey) to enable the Socket.IO Redis adapter plus Redis-backed presence and rate limiting; without it rooms/presence/rate limits are per process.
- Email is used only for confirmation codes; invites are still links, nothing else is sent by mail.
- Google login: add `user_identities(user_id, provider, subject)` and one callback route; sessions are already provider-agnostic.


## Docker

Two images, both pinned to exact base versions (`node:24.18.0-alpine`, `nginx:1.27.5-alpine`, `postgres:17.10-alpine`):

- `Dockerfile.server` — Node build stage + Node runtime (`server/`, `shared/`, `scripts/`, runs `server/index.ts` on `:3000`). Needs `DATABASE_URL` and the `S3_*` variables.
- `Dockerfile.client` — Node build stage (`pnpm run build`) + thin `nginx` runtime serving `dist/client` on `:80`; proxies `/api/`, `/uploads/`, `/socket.io/` to `http://server:3000` (`deploy/nginx.conf`).

`docker compose up --build` starts `db` + `rustfs` + `server` + `client`; the UI is on http://localhost:8080. Both images are published to GHCR by `.github/workflows/docker.yml` as `ghcr.io/<owner>/<repo>-server` and `ghcr.io/<owner>/<repo>-client`. The compose stack uses the `rustfs/rustfs:1.1.0` image with a persistent `rustfs` volume (HTTP API on `:9000` inside the network).

## Kubernetes

`deploy/helm/brdysch` is a Helm chart for the application only (server + client, Traefik Ingress
with cert-manager). PostgreSQL and S3-compatible storage (RustFS) are installed separately and wired
in through `database.*` and `server.extraEnv`; see `deploy/helm/brdysch/README.md`.

The live GitOps setup lives in **[murtll/brdysch-infra](https://github.com/murtll/brdysch-infra)**:
Flux CD v2, Traefik, cert-manager, local-path-provisioner, PostgreSQL, RustFS and the Brdysch
HelmRelease (chart pulled from this repository at `deploy/helm/brdysch`). Secrets there are sops/age
encrypted dotenv files; SMTP, S3 and database credentials are injected through the chart's
`server.extraEnv` / `server.extraEnvFrom`. Every push to `main` releases automatically: CI computes the next patch tag from the existing
`vX.Y.Z` tags (it fails if there are none — push the initial tag once, e.g. `v0.1.0`), publishes
image tags `X.Y.Z` and the chart as `oci://ghcr.io/murtll/charts/brdysch` version `X.Y.Z`, then
pushes the `vX.Y.Z` git tag; the infra repository's `OCIRepository` tracks the highest semver chart
tag and rolls it out automatically. Pushing a `vX.Y.Z` tag by hand builds that exact version
(useful for the initial release or a minor/major bump).

The client image renders its nginx config from `deploy/nginx.conf` at start, substituting
`BRDYSCH_SERVER_URL` (default `http://server:3000`, the chart sets it to the in-cluster server Service).
