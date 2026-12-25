# AGENTS.md

Conventions and traps for anyone (human or agent) changing Brdysch. Read `architecture.md` for the full design; this file is the working rulebook.

## Branches

- **Each agent session (feature, fix) works in its own git branch**, created from the current `main`, unless the user explicitly says otherwise. Do not commit directly to `main`; leave the branch ready for review/merge.

## Commands

```bash
pnpm install
pnpm run dev            # API :3000 + Vite :5173
p
pnpm run typecheck      # tsc client + server projects
pnpm run build          # dist/client
pnpm start              # production, serves dist/client on :3000
pnpm run seed           # demo users + board + widgets + fresh invite link
pnpm run db:reset
pnpm run uploads:migrate  # copy legacy data/uploads blobs into S3-compatible storage
```

- **pnpm only.** `pnpm-lock.yaml` and `pnpm-workspace.yaml` are tracked; do not reintroduce `package-lock.json`.
- **`tsx` CLI does not work in the build sandbox** (its IPC needs a unix socket). Run TS through `node --import tsx <file>`, which the package scripts already do.
- **No TCP binds in the sandbox**: never start the server or `vite` there. Verify with `tsc`, `vitest`, `vite build`, and fastify `app.inject()`.
- `.env` is optional and loaded with `node --env-file-if-exists=.env`; keep that flag when adding scripts.
- Production infra (Flux CD, Traefik, cert-manager, PostgreSQL, RustFS, HelmRelease) lives in **murtll/brdysch-infra**; this repo only carries the app and the `deploy/helm/brdysch` chart. Pushes to `main` auto-release: CI bumps the patch `vX.Y.Z` tag, publishes images `X.Y.Z` and the OCI chart, and the infra `OCIRepository` (semver range) rolls it out.
- Uploads live in S3-compatible object storage (RustFS, `S3_*` env). `pnpm test` needs a reachable store (default `http://localhost:9000`, `rustfsadmin`/`rustfsadmin`); tests isolate themselves with per-file buckets via `createTestBucket`/`dropTestBucket` in `server/db/testHelpers.ts`.
- `DATABASE_URL` is read at import time — set it *before* importing `server/app.ts` or `server/db/index.ts` (tests use `createTestSchema` in `server/db/testHelpers.ts`, which sets a per-file schema and rewrites `DATABASE_URL` before a dynamic import inside `beforeAll`).

## Layout and ownership

| Area | Contents |
|---|---|
| `shared/` | contract: `types.ts`, `socket.ts`, `constants.ts`, `permissions.ts`, `invite.ts`, `canvas.ts`, `elements.ts`, `richtext.ts`, `widgets.ts` (pure; no React, no Node) |
| `server/routes/` | REST endpoints only — validate, call a service, map to HTTP |
| `server/services/` | all business logic; REST and socket both call these |
| `server/realtime/` | `io.ts` (socket.io + notify helpers), `boardSocket.ts` (transport-agnostic handlers over `SocketLike`), `presence.ts` |
| `server/db/` | schema (`migrations.ts`) + one module per table; raw SQL, parameterized only |
| `client/store/` | Zustand stores: `boardStore`, `viewportStore`, `presenceStore`, `authStore`, `uiStore` |
| `client/canvas/` | viewport container, gestures, selection/marquee/drawing overlays |
| `client/elements/`, `client/widgets/` | one component per element kind / widget, plus `ElementView` / `WidgetView` dispatchers |
| `client/chrome/` | top bar, toolbar, inspector, share dialog, participants, zoom, presence layer |

## Invariants — do not break

1. **Server is the source of truth.** `boards.rev` is monotonic; every accepted mutation bumps it and stamps `elements.rev`. Mutations are last-write-wins: always apply, bump `version`, set `rebased` when `baseVersion` was stale.
2. **Deletes are tombstones** (`deleted = 1`). Live reads filter them; reconnect deltas must include them.
3. **Never trust client-supplied identity fields.** `boardId`, `createdBy`, `version`, `rev`, `deleted`, timestamps are always overwritten server-side.
4. **Authorize from the DB on every mutation** (`getMemberRole` + `can(...)`), never from `socket.data.role`.
5. **Element `data` is validated per kind on create AND on update merge.** Widget shapes go through `validateWidgetData`; malformed data must never be persisted or broadcast.
6. **Widget state changes only on the server** (`applyWidgetAction`), broadcast as a normal element update. Clients never spin a wheel or tick a timer locally: wheel uses `rotationDeg` + `spinAt`, timer uses absolute `endsAt` with `serverNow()`. Widgets are live on creation: there is no Start button and legacy `idle` phases behave as `running`; teacher-only structural controls always include a Reset.
7. **Widget response payloads are validated before scoring** and capped (64 KB); failures return `validation_error`, never a 500.
7b. **Students never receive locked content or fill-the-gaps template answers**: `server/services/elementView.ts` (`redactElementForRole`) strips them in snapshots, REST lists and per-role socket broadcasts; only `element:lock` / `widget:control` roles can mutate them. A fill-gaps blank's `answer` is stripped while it can still be retried and kept in `checks[blankId].answer` once the blank is locked (correct or out of attempts) for the hint, never the whole template. Fill-gaps blanks allow `maxAttempts` tries (1..10, set via `fill-gaps.setMaxAttempts`); `check` appends `{value, correct}` to `history` and the hint lists them.
8. **Uploads are membership-gated** (`GET`/`HEAD /uploads/:filename` resolves the cookie and the board role; non-members get 404) and streamed from object storage with Range forwarded (206/416). Objects live at `boards/<boardId>/<filename>`; deleting a board removes the whole prefix. The bucket is private — never expose it publicly, never serve uploads statically, never put bucket credentials in client code.
9. **Do not trust proxy headers**: no `trustProxy`, CSRF compares `Origin` to `Host`, rate limiting keys on the socket address.
10. **Element ids** must match `^[A-Za-z0-9_-]{1,64}$` and may not be `__proto__`/`constructor`/`prototype` (seed ids like `seed-el-1` are fine).
11. **Fixed overlays go in a portal.** Anything with `position: fixed` rendered inside the canvas layer is trapped by the transformed ancestor. Use `createPortal(document.body)` like `components/Modal.tsx` / `widgets/FillGapsWidget.tsx` (hint bubble).
11c. **Font family is a shared preset**: `shared/fonts.ts` — `FontFamilyId` (`sans` Inter, `serif` EB Garamond, `mono` IBM Plex Mono, `condensed` Oswald, `handwriting` Caveat, `display` Dela Gothic One) with bundled OFL woff2 in `public/fonts/` + `@font-face` in `client/index.css` (license texts in `public/licenses/`). Text and sticky elements carry optional `fontFamily` (absent = sans). On import, names matching a bundled family map directly; unknown names keep `fontName` and the dialog asks to pick a replacement (`shared/import/fonts.ts`), then applies it and drops `fontName`. The import text measurer uses the same stack.
11b. **Text styling is stored as marks, not markup**: `shared/richtext.ts` (`parseRuns`, `readRichText`); the editor is WYSIWYG contentEditable, viewers render `parseRuns(...)` spans. Never reintroduce `**` markers into rendered text.
12. **Canvas coordinates come from the surface rect**, not the window: `viewportStore.setSurface()`/`surfaceOrigin()`/`viewportSize()`. `BoardCanvas` measures and registers it; everything else (fit, paste-at-cursor, create-at-centre) reads it.
13. **Zoom API semantics**: `shared/canvas.zoomAt(v, anchor, nextK)` takes an absolute zoom; `zoomBy(v, anchor, factor)` takes a factor. `viewportStore.zoomAt` accepts a factor, `zoomTo` an absolute zoom.
14. **`shared/elements.applyPatch` applies `x/y/w/h/z`** and clamps to `MIN_SIZE`; never re-implement patches in a store.
14b. **Email confirmation is part of sign-up**: `POST /auth/register` creates an unverified user and emails a 6-digit code; login returns `email_not_verified` until `POST /auth/verify-email` succeeds. Codes are stored hashed (`server/db/verificationCodes.ts`), expire in 15 min with 5 attempts and a 60 s resend cooldown. Mail goes through `server/lib/mailer.ts` (SMTP from `SMTP_*`; with no `SMTP_HOST`, dev/test logs the message, production throws). HTML bodies are standalone templates in `server/emails/` (rendered by `server/lib/emailTemplate.ts`, logo inlined from `server/assets/mail-logo.png`). `insertUser` needs `emailVerified: true` for seed/test accounts that should skip verification.
14c. **Google sign-in is optional OAuth2 code flow with PKCE** (`server/auth/google.ts`, routes under `/api/auth/google/*`, identities in `user_identities`). State/verifier/nonce live in an `oauth_state` cookie (path `/api/auth/google`); ID tokens are verified against Google's JWKS (signature, `iss`, `aud`, `nonce`, `exp`). Unverified Google emails are refused; a matching local email is linked and marked verified.
15. **Optimistic writes must roll back** on `{ok:false}` acks and toast the mapped error; no phantom elements.
15b. **Settings apply live — never wait for Enter/blur.** Any inspector setting (numbers including native spinner arrows, text inputs, selects, swatches, widget settings such as fill-gaps attempts or timer duration) must reach the board on every change. `NumberField` and `DraftInput` commit on each `onChange` (`live` flag = intermediate, silent-failure commit); widget settings go through `emitWidgetControlLive` (coalescing queue in `client/realtime/controlQueue.ts`). Blur/Enter only flush the last value. Structural editors that reset a round (`quiz.setQuestions`, `matching.setPairs`, `scramble.setItems`, `fill-gaps.setTemplate`, cards) stay blur-committed so typing does not wipe student responses per keystroke.

## Boards: duplicates, soft delete, import

- `POST /api/boards/:boardId/duplicate` (`board:duplicate`, teachers only): copies live elements (new ids, widget live state reset, upload refs remapped) and copies the board's uploads via server-side S3 copy into the new board prefix; title is `<title> Copy <n>` (first free number, `nextCopyTitle`). Members are not copied — the copy has only its owner. Board settings menu on the board and the card kebab menu on `/boards` both offer Duplicate (toast with an "Open copy" link) and Delete (with a confirmation dialog).
- **Deleting a board is a soft delete**: `boards.deleted_at` is set instead of deleting rows; every read/authorization path filters `deleted_at IS NULL` (`findBoard`, `findBoardAccess`, `getMemberRole`, `listBoardSummaries`, element access/bumps, `sharesBoard`, invites via `findBoard`). Blobs and rows stay. Only account deletion (`deleteAccount`) removes owned boards physically.
- The New board dialog on `/boards` has an **Import** split button: it creates the board and navigates to `/b/<id>?import=<format>`, which `BoardPage` turns into the import dialog for that format.

## Database layer

- `server/db/connection.ts` — one `pg.Pool` (lazy, rebuilt when `DATABASE_URL` changes so parallel tests with per-file schemas work) wrapped by Kysely; `query`/`queryOne`/`withTransaction`/`db`/`getPool`. `pool.on("error")` is set and `statement_timeout` / `idle_in_transaction_session_timeout` / `application_name` come from `config.database`.
- `server/db/schema.ts` — typed `Database` tables for Kysely. Simple CRUD uses typed builders (`selectFrom`/`insertInto`/`updateTable`/`deleteFrom`); the atomic hot-path CTEs (bump rev + insert, CAS update, `jsonb_to_recordset`) stay raw SQL through `query`/`CompiledQuery.raw` so their shape and round trips do not change.
- Migrations: numbered files in `server/db/migrations/NNNN_name.sql`, applied by `server/db/migrator.ts` (forward-only, tracked in `kysely_migration`, advisory-locked, no introspection). `pnpm run db:migrate` runs them; `applyMigrations()` runs at boot. Do not reuse Kysely's own `Migrator` — its table introspection scans every schema and races parallel test schemas.
- Route request validation uses TypeBox schemas in `server/routes/schemas.ts` via `@fastify/type-provider-typebox` (`setValidatorCompiler` in `app.ts`); validation failures map in `setErrorHandler` to our `{error:{code:"validation_error"}}` shape. Business validation stays in services.
- Sliding sessions: `resolveSession` returns `{user, renewed}`; `requireUser(request, reply)` re-sends the `sid` cookie (same token, fresh `Max-Age`) when the row was extended. Socket handshakes pass `userFromRequestCookie` (DB extension only, no reply).

## Adding an element kind

1. `shared/types.ts`: add the kind to `ElementKind`, define `XxxElement` with `data`, add it to `Element`.
2. `shared/elements.ts`: `DEFAULT_SIZE`, `MIN_SIZE`, `createElement` defaults.
3. `client/elements/XxxView.tsx` + a case in `ElementView`'s dispatcher (memoised — keep the element prop immutable).
4. `client/chrome/Inspector.tsx`: editor fields for the kind.
5. `client/chrome/Toolbar.tsx` (+ `client/canvas/usePointerInteraction.tsx` if it needs a drag-to-create gesture).
6. `server/services/elements.ts`: server-side validation for `data` (and `widget: validateWidgetData` if interactive).
7. Tests: `shared/elements.test.ts` for defaults + patch/clamp; server validation test in `server/app.test.ts`.

## Shared widget base (`client/widgets/widgetBase.tsx`)

Every widget renders inside `WidgetFrame` and takes its shared chrome from `widgetBase.tsx` — never copy it per widget:

- `WIDGET_KIND_META` — one label + icon per kind (frame header, picker uses its own copy).
- `controlSpecs(element)` — the teacher toolbar and the Inspector's `ControlRow` read the same list. Kind-specific extras live in `kindControls`; the shared **Reset** is appended by `resetControl` (via a typed `RESET_ACTIONS` map) so no widget spells Reset out itself.
- `useWidgetControl(elementId)` — the single runner for `widget.control` (pending lock + toasts on `{ok:false}`).
- `WidgetScore` — the only score footer: `Score: value/max`, plus `WidgetDoneMark` (custom green SVG tick, control-icon style) when `done`. Scored widgets (quiz, matching, scramble, fill-gaps) render exactly this; do not add per-widget score labels.
- `WIDGET_CONTROL_ERROR_TEXT` — error copy for rejected controls.

## Adding a widget

1. `shared/types.ts`: `WidgetKind`, `XxxData`, `XxxElement`, plus its actions in `WidgetAction`; extend `WidgetResponsePayload` if students answer.
2. `shared/widgets.ts`: `WidgetDataMap`, `createWidgetData`, `applyWidgetAction` transitions (throw `WidgetActionError` for invalid phase), `validateWidgetData`, and `scoreResponse`/`maxScoreFor` if scored.
3. `client/widgets/XxxWidget.tsx` + case in `WidgetView`. Put kind-specific buttons in `widgetBase.tsx`'s `kindControls` and add its reset to `RESET_ACTIONS` — never duplicate Reset, the score footer or the control runner in the widget. If the kind is scored, use `WidgetScore`; if it has an average panel, it does not get one (aggregates stay in data).
4. `client/widgets/WidgetPicker.tsx`: add the picker entry.
5. Tests: `shared/widgets.test.ts` for transitions/scoring/validation; `server/services/widgets.test.ts` for response validation.

## Themes, board background, smart guides

- **Theme is per-user** (`users.theme`, `'light' | 'dark'`, default `'light'`): `PATCH /api/account/theme`, changed from the board settings menu and the Account page. `client/store/themeStore.ts` toggles `:root.dark` and `initTheme()` runs before React renders (localStorage + `prefers-color-scheme` fallback). Every colour utility must use the semantic tokens in `client/index.css` (`ink/surface/line/accent/danger/success/warn`); raw palette classes (`bg-white`, `text-neutral-900`, …) break dark mode. Exception: content painted on an explicitly coloured surface (flashcard faces, sticky notes, colour swatches) keeps fixed colours.
- **Board background is per-board** (`boards.background` JSONB `{ pattern: "none"|"dots"|"grid"|"lines", color?: "#rrggbb" }`) and **teacher-only** (`board:style`): `PATCH /api/boards/:boardId/background` bumps `boards.rev` and broadcasts `board.background`. `shared/background.ts` owns validation (`normalizeBoardBackground`) and the CSS pattern builder (`patternStyle`, zoom-scaled, world-anchored); the board settings → Background submenu edits it, duplication copies it. Absent = theme default canvas colour with no pattern.
- **Smart guides while dragging** live in `client/canvas/guides.ts` (pure: `snapToGuides`, `selectionBox`, `guideThreshold`) and paint in `GuidesOverlay` from `guidesStore` (screen space, constant stroke). Snap targets: edge/centre alignment with any other element, plus **equal spacing** (centre between two neighbours, or repeat the neighbour's existing gap). Snap threshold is `6px / zoom`; `Alt` disables grid snap and guides; the snapped delta is what gets committed.
- **Theme toggle** is persisted server-side via `updateAccountTheme` (optimistic, rolls back + toast on failure); the localStorage copy only avoids a flash before `/auth/me`. The logo mark in `Brand.tsx` is `/favicon.svg` used as a CSS mask over `bg-current`, so it follows the theme without a second asset.
- **Background palette** (`client/store/backgroundPalette.ts`): six square swatches; custom picks are stored in localStorage and take the first slot, pushing the last default out (`paletteFor`). The current board's colour always stays selectable. Board-settings submenus (Import, Sidebar position, Background) open as their own floating `Submenu` windows in a portal, positioned beside the root menu.

## Design guidelines (Miro-like, no AI slop)

The board is the product: clean, quiet, flat chrome; content leads.

- **No pill-shaped AI chrome.** Do not use `rounded-pill` for labels, hints, chips, buttons or callouts; use `rounded-sm`/`rounded` and only truly circular avatars/dots. No gradient/glow "AI" cards, no emoji as UI icons.
- **Icons are lucide, sized like controls** (`h-3.5 w-4`), in bordered square buttons (`h-7 w-7 rounded border`), never filled-pill badges; status marks are custom inline SVG in the same style (see `WidgetDoneMark`).
- **One neutral palette + one accent per state**: red only for wrong, green only for correct/done, blue only for selection; neutral `neutral-*` for chrome (`border-neutral-200`, `bg-white`, `text-neutral-900/500/400`). No multi-colour status art.
- **Text is plain**: `text-sm`/`text-xs`, sentence case, no shouting labels or decorative headings.
- **Hints/tooltips are small plain boxes** (`rounded-sm border-neutral-200 bg-white text-xs shadow-sm`), anchored to the thing they explain (portal + `getBoundingClientRect`, scaled with `viewportStore.k`), showing just the value — no prefix ("Correct answer:") when the context is obvious.
- **Score/status lives in the widget footer** via `WidgetScore`; controls live in the frame toolbar (teacher-only). Do not add floating counters, progress pills or extra badges inside the widget body.
- **Edit affordances** appear only on hover/focus (Inspector-driven), never as persistent overlays.
7. Nothing to change in `server/routes` — widget routes are kind-generic.

## Testing

- vitest, `environment: "node"`, no jsdom/RTL. Pure logic and fastify `inject` only; no DOM tests.
- `server/app.test.ts` mocks `./realtime/io` with `vi.mock`; **extend that mock whenever `io.ts` gains an export**, otherwise route tests fail with 500s.
- `server/realtime/boardSocket.test.ts` drives `attachHandlers` with a fake `SocketLike`; keep handlers free of direct `socket.io` imports.
- Each test must fail on a plausible bug. Don't pin incidentals (wording, field copies, defaults nobody reads).
- Cookie-bearing requests in inject tests need `headers: { cookie: state.ownerCookie }` — this includes `/uploads/*`, which is now auth-gated.

## Style

- TypeScript strict (`noUncheckedIndexedAccess`, `noUnusedLocals`, `verbatimModuleSyntax` → `import type`).
- Aliases: `@shared/*` in client code; `@/*` → `client/*`; relative imports in `server/` and `scripts/`.
- Tailwind v4 utilities + CSS-variable tokens in `client/index.css`; no `tailwind.config.js`.
- UI copy English, no emojis. Comments: one line, and only for a non-obvious constraint.

## Verify before claiming done

```bash
pnpm run typecheck && pnpm test && pnpm run build
pnpm run seed
```

The UI cannot be clicked in the sandbox — say so explicitly instead of claiming visual verification. Until someone runs `pnpm run dev` on a normal machine, treat browser behaviour as unverified.

## Kubernetes

`deploy/helm/brdysch` deploys the app only: server (2 replicas, `RollingUpdate`, Socket.IO rooms/presence/rate limits shared through Redis when `REDIS_URL` is set, no persistent volume — uploads live in object storage) and client nginx behind a Traefik Ingress with cert-manager. Postgres and RustFS are separate; the chart reaches them via `database.*` and `server.extraEnv`. `deploy/nginx.conf` is an nginx template: `BRDYSCH_SERVER_URL` is substituted at container start, so compose still works.

15. **Avatars are membership-gated like uploads**: stored under `avatars/<userId>/<id>.<ext>` in the object store, served by `GET /avatars/:userId` only to the owner or a user sharing a board (`sharesBoard`). `users.avatar_key` + `avatar_updated_at` produce the versioned `avatarUrl` (`/avatars/<id>?v=<ts>`); replace the pointer only after the new blob is stored, then drop the old one.
16. **Profile changes go through `server/routes/account.ts` / `server/services/account.ts`**: email switches only after the code sent to the NEW address (`email_change_codes`) is confirmed; a password change deletes every other session row and keeps the caller's; deleting the account removes owned boards + blobs and clears the session cookie.
18. **Board import (`shared/import/`)**: format parsers are pure modules returning `ImportedBoard` (intermediate elements + assets + summary + notes); `shared/import/build.ts` turns them into real elements (anchor centring, z, image upload refs) and `client/import/runImport.ts` orchestrates uploads and 100-item batch creates. Miro's `.rtb` backup is encrypted server-side and must be rejected with the paste-the-clipboard explanation; never invent pixels for Miro clipboard image references. Formats are Miro clipboard (`miro-data-v1`), UniDraw (`.unidraw` JSON + `unidraw-data-v2` clipboard) and BPMN 2.0 XML. Import UI lives behind the sidebar's bottom settings button → Import → format.
17. **Canvas hot path must stay layout-read free**: pointer handlers read `surfaceOrigin()` (cached by BoardCanvas' ResizeObserver), never `getBoundingClientRect()`; freehand samples `getCoalescedEvents()` through `client/canvas/strokeSampling.ts`; drawing preview lives in `client/store/drawingStore.ts` so a move re-renders only the polyline.
