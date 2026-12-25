# Miro-like Collaborative Whiteboard — Architecture Spec

Single package, TypeScript end-to-end. Server is the source of truth for element state; client renders a hand-rolled infinite canvas. Every decision below is final: parallel slices implement against it without coordination.
## 0. Decisions log

| # | Decision |
|---|---|
| D1 | One package at repo root, no workspaces, `pnpm` only. |
| D2 | DB: **`node:sqlite` `DatabaseSync`** (built into Node 26). No native modules. Sync API: `db.prepare(sql).all()/.get()/.run()`, `db.exec()`. Boot pragmas: `journal_mode=WAL`, `foreign_keys=ON`, `busy_timeout=5000`. |
| D3 | Uploads: max **200 MB** per file, streamed to S3-compatible object storage (RustFS) at `boards/<boardId>/<uuid>.<ext>`; mime + original name + byte size in `uploads`. No image processing (no `sharp`). |
| D4 | Imports: client files import shared code as `@shared/*` and client siblings as `@/*` (tsconfig `paths` + Vite `resolve.alias`, vitest aliases both). `server/` and `scripts/` import shared with **relative** paths (no aliases). |
| D5 | Realtime: Socket.IO, default namespace, rooms `board:<boardId>`; server-authoritative LWW with `version` per element and monotonic `rev` per board. |
| D6 | Resync = **rev-delta from SQLite** (`elements.rev > sinceRev`), not an in-memory log; correct across restarts. Full snapshot when no `sinceRev`. |
| D7 | No offline queue: while the socket is down the board is read-only with a "Reconnecting…" banner. |
| D8 | No undo/redo, no rotation, no comments, no CRDT. |
| D9 | Render all elements (no virtualization); board cap 2000 elements → `413 board_full`. |
| D10 | Z-order = DOM order ascending by `z` (integer, step 1, ties by `id`); no aspect lock. |
| D11 | Drag/resize snap to an 8 px grid; `Alt` disables snap; no grid rendering. |
| D12 | Students answer interactive widgets inline on the card (no private answer sheet); the canvas shows only aggregates. Teachers see and use the same inline view and may answer to practise; only students count toward the aggregate. |
| D13 | Widget teacher actions execute **only on the server** (`applyWidgetAction` is pure/shared, called server-side) and broadcast as element updates. |
| D14 | Auth: opaque 32-byte session token in `sid` cookie, sha256 stored in `sessions`. No JWT. Passwords via `node:crypto` scrypt. |
| D15 | CSRF: `SameSite=Lax` + strict `Origin`/`Host` check on non-GET requests + JSON-only bodies. No CSRF tokens. |
| D16 | Invites: 32 random bytes base64url, sha256 stored. Email invite `maxUses=1`; link invite `maxUses=50`. |
| D17 | Timer/wheel consistency without server timers: state stores absolute server timestamps (`endsAt`, `spinAt`); clients use `serverNow() = Date.now() + clockOffsetMs`. |
| D18 | Media duration measured client-side (`HTMLMediaElement.duration`), sent in element data; server never transcodes. |
## 1. Dependencies (name only; why)

Runtime: `fastify`, `@fastify/cookie` (session cookie), `@fastify/multipart` (200 MB streamed uploads), `@fastify/static` (built client), `@aws-sdk/client-s3` + `@aws-sdk/lib-storage` (RustFS object storage), `socket.io`, `socket.io-client`, `react`, `react-dom`, `react-router-dom` (routes), `zustand` (stores), `lucide-react` (icons).

Dev: `vite`, `@vitejs/plugin-react`, `typescript`, `tsx` (run server/seed without a build), `vitest` (pure-logic tests), `tailwindcss`, `@tailwindcss/vite` (Tailwind v4), `concurrently` (single `pnpm dev`), `@types/node`, `@types/react`, `@types/react-dom`.

Dropped on purpose: `better-sqlite3` (superseded by `node:sqlite`), `sharp`, any ORM, any canvas library.
## 2. package.json scripts (exact)

```json
{"dev":"concurrently -k -n api,web -c blue,magenta \"pnpm dev:server\" \"pnpm dev:web\"",
 "dev:server":"tsx watch --clear-screen=false server/index.ts",
 "dev:web":"vite",
 "build":"vite build",
 "start":"NODE_ENV=production tsx server/index.ts",
 "seed":"tsx scripts/seed.ts",
 "db:reset":"rm -rf data/app.db data/app.db-wal data/app.db-shm",
 "test":"vitest run","test:watch":"vitest","typecheck":"tsc -p tsconfig.json --noEmit"}
```

Env (`server/lib/config.ts`, defaults): `PORT=3000`, `DATABASE_URL=postgres://postgres:postgres@localhost:5432/brdysch`, `SMTP_HOST=` (empty = log codes in dev; required in production), `SMTP_PORT=587`, `SMTP_SECURE`, `SMTP_USER`, `SMTP_PASS`, `SMTP_FROM`, `S3_ENDPOINT=http://localhost:9000`, `S3_REGION=us-east-1`, `S3_BUCKET=brdysch-uploads`, `S3_ACCESS_KEY=rustfsadmin`, `S3_SECRET_KEY=rustfsadmin`, `S3_FORCE_PATH_STYLE=true`, `COOKIE_SECURE=false`, `SESSION_TTL_DAYS=30`, `NODE_ENV=development`.
## 3. File tree with slice ownership

Slices: **[A] server-auth-db**, **[B] client-shell**, **[C] canvas-core**, **[D] widgets**, **[E] realtime-permissions-tests**. Every file below appears exactly once; no slice edits another slice's files. Owned by nobody (generated/ignored): `data/`, `dist/`, `node_modules/`, `architecture.md`. `pnpm-lock.yaml` and `pnpm-workspace.yaml` are tracked. The package manager is pnpm (`pnpm install`, `pnpm dev`, `pnpm test`, …).

```
root:      package.json  tsconfig.json  vite.config.ts  vitest.config.ts  index.html  .gitignore
           (vite root = repo, outDir dist/client, proxies /api /socket.io /uploads; aliases @shared/* -> shared/*, @/* -> client/*)
           [B]
shared/:   types.ts socket.ts constants.ts permissions.ts(+test) invite.ts(+test)      [E]
           canvas.ts(+test) elements.ts(+test)                                         [C]
           widgets.ts(+test)                                                           [D]
scripts/:  seed.ts   .env.example (root)                                          [A]
server/:   index.ts app.ts  lib/{config,errors,ids,rateLimit,objectStore(+test),uploadStore(+test),mailer,emailTemplate}.ts
           emails/*.html  assets/mail-logo.png                                         [A]
           db/{index,migrations(+test),users,sessions,boards,members,invites,elements,uploads,widgetResponses}.ts [A]
           auth/{password(+test),session}.ts                                            [A]
           services/{boards,elements,members,invites,uploads,widgets}.ts                [A]
           routes/{auth,boards,members,invites,uploads,widgets}.ts                      [A]
           realtime/{io,boardSocket,presence(+test)}.ts                                 [E]
client/:   main.tsx App.tsx routes.tsx index.css                                       [B]
           api/{client,auth,boards,members,invites,uploads,widgets}.ts                  [B]
           store/{authStore,boardStore(+test),viewportStore,presenceStore,uiStore}.ts   [B]
           realtime/{socket,useBoardSocket}.ts  hooks/{useKeyboardShortcuts,useServerClock}.ts [B]
           lib/{clipboard,format}.ts  components/{Button,Field,Modal,Toast,Avatar,Spinner}.tsx [B]
           pages/{Login,Register,Boards,Board,Invite}Page.tsx                            [B]
           chrome/{TopBar,Toolbar,Inspector,ZoomControls,PresenceLayer,ParticipantsPanel,ShareDialog}.tsx [B]
           canvas/{BoardCanvas,useViewportControls,usePointerInteraction,SelectionOverlay,
                   MarqueeRect,DrawingPreview}.tsx                                      [C]
           elements/{ElementView,StickyView,TextView,ShapeView,ArrowView,FreehandView,
                     ImageView,AudioView,VideoView,TextEditor}.tsx                      [C]
           media/{MediaDialog.tsx,useMediaRecorder.ts,uploadMedia.ts}                   [C]
           widgets/{WidgetView,WidgetFrame,QuizWidget,FlashcardsWidget,WheelWidget,
                    MatchingWidget,FillGapsWidget,ScrambleWidget,TimerWidget,WidgetPicker,
                    widgetBase}.tsx [D]
```

Placeholder-only files that must exist but stay minimal: `client/index.css`, `client/components/{Spinner,Avatar}.tsx`, `client/api/widgets.ts`.
## 4. Cross-slice import contract

Only these symbols cross slice boundaries; anything else is a spec violation. Client files import shared code as `@shared/*` and other client directories as `@/*`; `server/` and `scripts/` import shared with relative paths only.

| Producer | Consumer | Guaranteed symbols |
|---|---|---|
| [E] `shared/types.ts` | all | every type in §5–§8, `ApiErrorCode` |
| [E] `shared/socket.ts` | [A],[B],[E] | `ClientToServerEvents`, `ServerToClientEvents`, `JoinAck`, `MutAck` |
| [E] `shared/constants.ts` | all | `MIN_ZOOM, MAX_ZOOM, ZOOM_STEP, GRID_SIZE, Z_BASE, STICKY_COLORS, SHAPE_FILLS, STROKE_COLORS, PRESENCE_COLORS, presenceColor, CURSOR_THROTTLE_MS, MAX_UPLOAD_BYTES, MAX_ELEMENTS_PER_BOARD, WHEEL_DURATION_MS, DRAG_PATCH_MS` |
| [E] `shared/permissions.ts` | [A],[B],[D] | `Role, BoardAction, ROLE_RANK, can, roleAtLeast, assignableRoles, isInvitableRole` |
| [E] `shared/invite.ts` | [A],[B] | `INVITE_TOKEN_RE, isValidInviteToken, inviteMaxUses, isInviteUsable` |
| [C] `shared/canvas.ts` | [B],[C],[D] | all §9 math |
| [C] `shared/elements.ts` | [A],[B],[C],[D] | `MIN_SIZE, DEFAULT_SIZE, createElement, applyPatch, validatePatch, clampGeometry, nextZ, sortByZ, duplicateElement` |
| [D] `shared/widgets.ts` | [A],[B],[D] | `isWidgetKind, createWidgetData, applyWidgetAction, scoreResponse, aggregateStats, normalizeAnswer, scrambleTiles, pickWheelIndex, wheelTargetRotation, formatDuration` |
| [A] `server/services/*` | [E] | §4.1 |
| [A] `server/auth/session.ts` | [E] | `userFromRequestCookie(cookieHeader?: string): UserPublic \| null` |
| [A] `server/db/index.ts` | [E] | `db: DatabaseSync`, `newId(): string` |
| [E] `server/realtime/io.ts` | [A] | `createIo(app: FastifyInstance): IoServer`, `registerBoardSocket(io: IoServer): void` |
| [B] `client/store/*` | [C],[D] | §11 store shapes |
| [B] `client/api/uploads.ts` | [C] | `uploadFile(boardId, file: Blob, meta: {kind: UploadKind; filename: string; durationMs?: number}): Promise<Upload>` |
| [D] `client/widgets/WidgetView.tsx` | [C] | `WidgetView` component, props `{element: WidgetElement}` |
### 4.1 Server services (shared by REST routes and socket handlers)

```ts
// server/services/boards.ts
getBoardSnapshot({userId, boardId, sinceRev?}): {ok:true; board: Board; role: Role; rev: number; elements: Element[]; members: MemberSummary[]} | {ok:false; error: ApiErrorCode}
listBoards(userId): BoardSummary[]
createBoard(userId, title): Board
renameBoard(userId, boardId, title): {ok:true; board: Board} | {ok:false; error: ApiErrorCode}
deleteBoard(userId, boardId): {ok:true} | {ok:false; error: ApiErrorCode}
getRole(boardId, userId): Role | null
// server/services/elements.ts
createElementAsUser({userId, boardId, element}): {ok:true; element: Element; rev: number} | Fail
createElementsAsUser({userId, boardId, elements}): {ok:true; elements: Element[]; rev: number} | Fail
updateElementAsUser({userId, boardId, id, patch, baseVersion}): {ok:true; element: Element; rev: number; rebased: boolean} | Fail
deleteElementAsUser({userId, boardId, id}): {ok:true; id: string; rev: number} | Fail
listElementsForUser(userId, boardId): {ok:true; rev: number; elements: Element[]} | Fail
// server/services/widgets.ts
applyWidgetControl({userId, boardId, elementId, action}): {ok:true; element: Element; rev: number} | Fail
submitWidgetResponse({userId, boardId, elementId, response}): {ok:true; aggregate: WidgetAggregate; rev: number} | Fail
getWidgetResponses(userId, boardId, elementId): {ok:true; responses: WidgetResponse[]; aggregate: WidgetAggregate} | Fail
// server/services/members.ts
addMemberByEmail(actorId, boardId, email, role): {ok:true; member: Membership} | Fail
changeMemberRole(actorId, boardId, userId, role): {ok:true; member: Membership} | Fail
removeMember(actorId, boardId, userId): {ok:true} | Fail
// server/services/invites.ts
createInvite(actorId, boardId, {role, email?, expiresInHours?}): {ok:true; invite: Invite; token: string; url: string} | Fail
listInvites(actorId, boardId): {ok:true; invites: Invite[]} | Fail
revokeInvite(actorId, boardId, inviteId): {ok:true} | Fail
previewInvite(token): {ok:true; preview: InvitePreview} | Fail
acceptInvite(userId, token): {ok:true; board: Board; role: Role} | Fail
// server/services/uploads.ts
saveUpload({userId, boardId, stream, filename, mime, kind, durationMs?}): Promise<{ok:true; upload: Upload} | Fail>
// type Fail = {ok:false; error: ApiErrorCode}
```

Socket handlers broadcast exactly what the service returned; they add only permission gate, presence and room routing. `rev` in results is the new board rev (unchanged for readers).
## 5. Shared types (`shared/types.ts`, owned by [E])

```ts
export type Id = string;                        // uuid v4 via crypto.randomUUID (seed ids are fixed strings)
export type Role = 'teacher' | 'student';
export type InviteRole = 'teacher' | 'student';
export type UploadKind = 'image' | 'audio' | 'video';
export type StickyColor = 'yellow' | 'green' | 'blue' | 'pink' | 'orange' | 'purple';
export type Tool = 'select' | 'hand' | 'sticky' | 'text' | 'shape' | 'arrow' | 'pencil';

export interface UserPublic { id: Id; email: string; name: string; createdAt: number }
export interface Board { id: Id; title: string; ownerId: Id; rev: number; createdAt: number; updatedAt: number }
export interface BoardSummary { id: Id; title: string; role: Role; ownerName: string; memberCount: number; updatedAt: number }
export interface Membership { boardId: Id; userId: Id; role: Role; createdAt: number; user: UserPublic }
export type MemberSummary = Pick<Membership, 'userId' | 'role'> & { name: string; email: string };
export interface Invite { id: Id; boardId: Id; role: InviteRole; email: string | null; expiresAt: number | null;
  maxUses: number; uses: number; revoked: boolean; createdBy: Id; createdAt: number }
export interface InvitePreview { boardId: Id; boardTitle: string; inviterName: string; role: InviteRole; email: string | null; expiresAt: number | null }
export interface Upload { id: Id; boardId: Id; url: string; filename: string; originalName: string;
  mime: string; size: number; kind: UploadKind; durationMs: number | null; createdAt: number }
export type ApiErrorCode =
  | 'unauthenticated' | 'forbidden' | 'not_found' | 'validation_error' | 'conflict' | 'board_full'
  | 'email_taken' | 'invalid_credentials' | 'too_many_attempts'
  | 'invite_invalid' | 'invite_expired' | 'invite_revoked' | 'invite_exhausted' | 'email_mismatch' | 'already_member'
  | 'upload_too_large' | 'unsupported_media_type' | 'internal_error';
```
### 5.1 Element union

Geometry is world pixels at zoom 1; `data` is JSON in SQLite and shallow-merged on patch.

```ts
export type ElementKind = 'sticky' | 'text' | 'shape' | 'arrow' | 'freehand' | 'image' | 'audio' | 'video'
  | 'quiz' | 'flashcards' | 'wheel' | 'matching' | 'scramble' | 'timer';
export type WidgetKind = 'quiz' | 'flashcards' | 'wheel' | 'matching' | 'scramble' | 'timer';

export interface ElementBase { id: Id; boardId: Id; kind: ElementKind; x: number; y: number; w: number; h: number;
  z: number; createdBy: Id; version: number; rev: number; deleted: boolean; createdAt: number; updatedAt: number }

export interface StickyElement   extends ElementBase { kind: 'sticky';   data: { text: string; color: StickyColor } }
export interface TextElement     extends ElementBase { kind: 'text';     data: { text: string; fontSize: number; align: 'left' | 'center' | 'right'; color: string } }
export interface ShapeElement    extends ElementBase { kind: 'shape';    data: { shape: 'rect' | 'ellipse' | 'triangle' | 'diamond'; fill: string; stroke: string; strokeWidth: number } }
export interface ArrowElement    extends ElementBase { kind: 'arrow';    data: { points: number[]; stroke: string; strokeWidth: number; arrowhead: 'end' | 'both' | 'none' } }
export interface FreehandElement extends ElementBase { kind: 'freehand'; data: { points: number[]; stroke: string; strokeWidth: number } }
export interface MediaData { uploadId: Id; url: string; title: string; durationMs: number; source: 'upload' | 'recording' }
export interface ImageElement    extends ElementBase { kind: 'image'; data: { uploadId: Id; url: string; naturalW: number; naturalH: number; alt: string } }
export interface AudioElement    extends ElementBase { kind: 'audio'; data: MediaData }
export interface VideoElement    extends ElementBase { kind: 'video'; data: MediaData }

export interface QuizQuestion { id: Id; prompt: string; choices: string[]; correctIndex: number }
export interface QuizData { title: string; questions: QuizQuestion[]; phase: 'idle' | 'running' | 'revealed'; currentIndex: number }
export interface Flashcard { id: Id; front: string; back: string }
export interface FlashcardsData { title: string; cards: Flashcard[]; order: number[]; index: number; flipped: boolean }
export interface WheelData { title: string; segments: string[]; spinId: Id; spinAt: number; durationMs: number; rotationDeg: number; resultIndex: number | null }
export interface MatchPair { id: Id; left: string; right: string }
export interface MatchingData { title: string; pairs: MatchPair[]; round: number; leftOrder: number[]; rightOrder: number[]; phase: 'idle' | 'running'; resolved?: Id[]; lastAttempt?: { leftId: Id; rightId: Id; correct: boolean; at: number } | null }
export interface ScrambleItem { id: Id; mode: 'scramble' | 'gapfill'; prompt: string; answer: string }
export interface ScrambleData { title: string; items: ScrambleItem[]; index: number; phase: 'idle' | 'running' | 'revealed' }
export interface TimerData { title: string; durationSec: number; running: boolean; endsAt: number | null; remainingMs: number }

export interface QuizElement extends ElementBase { kind: 'quiz'; data: QuizData }
export interface FlashcardsElement extends ElementBase { kind: 'flashcards'; data: FlashcardsData }
export interface WheelElement extends ElementBase { kind: 'wheel'; data: WheelData }
export interface MatchingElement extends ElementBase { kind: 'matching'; data: MatchingData }
export interface ScrambleElement extends ElementBase { kind: 'scramble'; data: ScrambleData }
export interface TimerElement extends ElementBase { kind: 'timer'; data: TimerData }

export type WidgetElement = QuizElement | FlashcardsElement | WheelElement | MatchingElement | ScrambleElement | TimerElement;
export type Element = StickyElement | TextElement | ShapeElement | ArrowElement | FreehandElement
  | ImageElement | AudioElement | VideoElement | WidgetElement;
export type ElementPatch = Partial<Pick<ElementBase, 'x' | 'y' | 'w' | 'h' | 'z'>> & { data?: Record<string, unknown> };

export type WidgetAction =
  | { type: 'quiz.prev' } | { type: 'quiz.next' } | { type: 'quiz.reset' }
  | { type: 'quiz.setQuestions'; questions: QuizQuestion[] }
  | { type: 'flashcards.next' } | { type: 'flashcards.prev' } | { type: 'flashcards.flip' } | { type: 'flashcards.shuffle' }
  | { type: 'flashcards.setCards'; cards: Flashcard[] }
  | { type: 'wheel.spin' } | { type: 'wheel.reset' } | { type: 'wheel.setSegments'; segments: string[] }
  | { type: 'matching.shuffle' } | { type: 'matching.reset' }
  | { type: 'matching.setPairs'; pairs: MatchPair[] }
  | { type: 'matching.attempt'; leftId: Id; rightId: Id }
  | { type: 'scramble.next' } | { type: 'scramble.reset' }
  | { type: 'scramble.setItems'; items: ScrambleItem[] }
  | { type: 'timer.start' } | { type: 'timer.pause' } | { type: 'timer.reset' } | { type: 'timer.setDuration'; durationSec: number };

export type WidgetResponsePayload =
  | { kind: 'quiz'; answers: { questionId: Id; choiceIndex: number }[] }
  | { kind: 'matching'; matches: { leftId: Id; rightId: Id }[] }
  | { kind: 'scramble'; items: { itemId: Id; response: string }[] };

export interface WidgetResponse { boardId: Id; elementId: Id; userId: Id; userName: string; round: number;
  score: number; maxScore: number; payload: WidgetResponsePayload; updatedAt: number }
export interface WidgetAggregate { elementId: Id; round: number; responded: number; expected: number;
  avgScore: number; maxScore: number; correctCount: number }
export interface BoardSnapshot { board: Board; role: Role; rev: number; elements: Element[]; members: MemberSummary[]; serverNow: number }
```
## 6. SQLite schema (`server/db/migrations.ts`)

`MIGRATIONS: string[]` executed via `db.exec()` in one transaction at boot — that is the whole migration system (no version table). Timestamps: epoch ms `INTEGER`; booleans `0/1`.

```sql
CREATE TABLE IF NOT EXISTS users (id TEXT PRIMARY KEY, email TEXT NOT NULL UNIQUE, name TEXT NOT NULL,
  password_hash TEXT NOT NULL, created_at INTEGER NOT NULL); CREATE UNIQUE INDEX IF NOT EXISTS idx_users_email_lower ON users(lower(email));
CREATE TABLE IF NOT EXISTS sessions (token_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at INTEGER NOT NULL, expires_at INTEGER NOT NULL, user_agent TEXT); CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);
CREATE TABLE IF NOT EXISTS boards (id TEXT PRIMARY KEY, title TEXT NOT NULL,
  owner_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, rev INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS board_members (board_id TEXT NOT NULL REFERENCES boards(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role TEXT NOT NULL CHECK (role IN ('teacher','student')), created_at INTEGER NOT NULL,
  PRIMARY KEY (board_id, user_id)); CREATE INDEX IF NOT EXISTS idx_board_members_user ON board_members(user_id);
CREATE TABLE IF NOT EXISTS invites (id TEXT PRIMARY KEY, board_id TEXT NOT NULL REFERENCES boards(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE, email TEXT, role TEXT NOT NULL CHECK (role IN ('teacher','student')),
  created_by TEXT NOT NULL REFERENCES users(id), created_at INTEGER NOT NULL, expires_at INTEGER,
  max_uses INTEGER NOT NULL, uses INTEGER NOT NULL DEFAULT 0, revoked INTEGER NOT NULL DEFAULT 0); CREATE INDEX IF NOT EXISTS idx_invites_board ON invites(board_id);
CREATE TABLE IF NOT EXISTS elements (id TEXT PRIMARY KEY, board_id TEXT NOT NULL REFERENCES boards(id) ON DELETE CASCADE,
  kind TEXT NOT NULL, x REAL NOT NULL, y REAL NOT NULL, w REAL NOT NULL, h REAL NOT NULL, z INTEGER NOT NULL,
  data TEXT NOT NULL, created_by TEXT NOT NULL, version INTEGER NOT NULL, rev INTEGER NOT NULL,
  deleted INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL); CREATE INDEX IF NOT EXISTS idx_elements_board_rev ON elements(board_id, rev); CREATE INDEX IF NOT EXISTS idx_elements_board_deleted ON elements(board_id, deleted);
CREATE TABLE IF NOT EXISTS uploads (id TEXT PRIMARY KEY, board_id TEXT NOT NULL REFERENCES boards(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id), filename TEXT NOT NULL UNIQUE, original_name TEXT NOT NULL,
  mime TEXT NOT NULL, size INTEGER NOT NULL, kind TEXT NOT NULL CHECK (kind IN ('image','audio','video')),
  duration_ms INTEGER, created_at INTEGER NOT NULL); CREATE INDEX IF NOT EXISTS idx_uploads_board ON uploads(board_id);
CREATE TABLE IF NOT EXISTS widget_responses (element_id TEXT NOT NULL REFERENCES elements(id) ON DELETE CASCADE,
  board_id TEXT NOT NULL, user_id TEXT NOT NULL, round INTEGER NOT NULL DEFAULT 0, payload TEXT NOT NULL,
  score REAL NOT NULL DEFAULT 0, max_score REAL NOT NULL DEFAULT 0, updated_at INTEGER NOT NULL,
  PRIMARY KEY (element_id, user_id, round)); CREATE INDEX IF NOT EXISTS idx_widget_responses_board ON widget_responses(board_id, element_id);
```


No `board_events` table — rev-delta reads `elements` (D6). Deletes are tombstones (`deleted=1`, kept forever): `GET .../elements` filters `deleted=0`, rev-delta includes them.

`bumpRev(boardId)` (one transaction): `UPDATE boards SET rev = rev + 1, updated_at = ? WHERE id = ?` then `SELECT rev ...`; that rev is written to the element row. New elements start at `version = 1`.
## 7. REST API

Base `/api`; JSON bodies unless noted; errors are HTTP status + `{ error: { code: ApiErrorCode, message: string } }`; cookie `sid`; auth required except `POST /auth/register`, `POST /auth/login`, `GET /invites/:token`, `GET /health`, `/uploads/*`.

| Method | Path | Body | Success | Errors |
|---|---|---|---|---|
| GET | `/health` | — | `200 {ok:true}` | — |
| POST | `/auth/register` | `{email,name,password}` | `201 {user}` + cookie | 400 `validation_error` (email format, name 1..60, password ≥8), 409 `email_taken` |
| POST | `/auth/login` | `{email,password}` | `200 {user}` + cookie | 400, 401 `invalid_credentials`, 429 `too_many_attempts` |
| POST | `/auth/logout` | — | `204` | 401 |
| GET | `/auth/me` | — | `200 {user}` | 401 `unauthenticated` |
| GET | `/boards` | — | `200 {boards: BoardSummary[]}` (`updatedAt DESC`) | 401 |
| POST | `/boards` | `{title}` | `201 {board}` (creator becomes teacher) | 400 (title 1..120), 401 |
| GET | `/boards/:boardId` | — | `200 {board, role, members, invites?}` (`invites` teacher only) | 401, 403, 404 |
| PATCH | `/boards/:boardId` | `{title}` | `200 {board}` | 400, 401, 403 (teacher), 404 |
| DELETE | `/boards/:boardId` | — | `204` | 401, 403 (teacher), 404 |
| GET | `/boards/:boardId/elements` | — | `200 {rev, elements}` (`deleted=0`) | 401, 403, 404 |
| POST | `/boards/:boardId/elements/batch` | `{elements: Element[]}` (≤100) | `201 {rev, elements}` | 400, 401, 403, 413 `board_full` |
| GET | `/boards/:boardId/members` | — | `200 {members}` | 401, 403, 404 |
| POST | `/boards/:boardId/members` | `{email, role: InviteRole}` | `201 {member}` | 400, 401, 403 (owner), 404 (no such user), 409 `already_member` |
| PATCH | `/boards/:boardId/members/:userId` | `{role: InviteRole}` | `200 {member}` | 400, 401, 403, 404, 409 `conflict` (target is the board creator) |
| DELETE | `/boards/:boardId/members/:userId` | — | `204` | 401, 403, 404, 409 `conflict` (owner) |
| POST | `/boards/:boardId/invites` | `{role: InviteRole, email?, expiresInHours?}` | `201 {invite, token, url}` | 400, 401, 403, 404 (email not a user) |
| GET | `/boards/:boardId/invites` | — | `200 {invites}` | 401, 403 |
| DELETE | `/boards/:boardId/invites/:inviteId` | — | `204` (`revoked=1`) | 401, 403, 404 |
| GET | `/invites/:token` | — | `200 {preview: InvitePreview}` | 404 `invite_invalid`, 410 `invite_expired`/`invite_revoked`/`invite_exhausted` |
| POST | `/invites/:token/accept` | — | `200 {board, role}` | 401, 403 `email_mismatch`, 409 `already_member`, 404, 410 |
| POST | `/boards/:boardId/uploads` | multipart `file`, `kind`, `durationMs?` | `201 {upload}` | 400, 401, 403, 413 `upload_too_large`, 415 `unsupported_media_type` |
| GET | `/boards/:boardId/widgets/:elementId/responses` | — | `200 {responses, aggregate}` (teacher all, student own row + aggregate) | 401, 403, 404 |
| POST | `/boards/:boardId/widgets/:elementId/responses` | `WidgetResponsePayload` | `200 {aggregate}` | 400, 401, 403, 404, 409 `conflict` (widget not running) |

`GET` / `HEAD /uploads/:filename` — the server resolves the cookie, checks board membership (non-members get 404), then streams the object from the bucket (`boards/<boardId>/<filename>`) with `Range` support (video seeking → 206, unsatisfiable → 416), immutable cache headers and `Content-Type` from the stored upload row. The bucket is private: reads go through this route only. Writes require membership; a board delete removes every object under its prefix.

Upload rules (`server/services/uploads.ts`): image `image/png|jpeg|gif|webp`, audio `audio/mpeg|mp4|wav|webm|ogg`, video `video/mp4|webm|quicktime`; 200 MB cap for all kinds (`MAX_UPLOAD_BYTES`). Stored name `<uuid><ext>`, `ext` from the mime allowlist — never from the client filename. The file part is streamed straight to object storage while multipart fields are collected; kind/duration are validated against the stored mime on record, and any failure or failed row insert deletes the uploaded object.

Rate limit: `/auth/login` and `/auth/register` — 10 failures / 15 min per `email|ip` (in-memory sliding window) → 429 `too_many_attempts`.

Invite uses: `POST /invites/:token/accept` increments `uses` and sets `revoked=1` once `uses >= maxUses` (email invites are single-use); an existing member gets `409 already_member` without consuming a use.
## 8. Socket.IO protocol (`shared/socket.ts`)

Path `/socket.io`, default namespace, same-origin (Vite proxies). Handshake auth = `sid` cookie resolved before `connection`; failure → `next(new Error('unauthenticated'))` → client redirects to `/login`. Rooms `board:<boardId>`. `socket.data = { user: UserPublic; boardId?: string; role?: Role }`.
### Client → Server

| Event | Payload | Ack | Gate |
|---|---|---|---|
| `board.join` | `{boardId, sinceRev?}` | `JoinAck` | member (`board:read`) |
| `board.leave` | `{}` | — | in room |
| `element.create` | `{element: Element}` | `MutAck` | `element:create` |
| `element.update` | `{id, patch: ElementPatch, baseVersion: number}` | `MutAck` | `element:update` |
| `element.delete` | `{id}` | `MutAck` | `element:delete` |
| `cursor.move` | `{x, y}` (world) | — | in room |
| `selection.set` | `{elementIds: Id[]}` (≤200) | — | in room |
| `widget.control` | `{elementId, action: WidgetAction}` | `MutAck` | `widget:control` |
| `widget.respond` | `{elementId, response: WidgetResponsePayload}` | `MutAck` | `widget:respond` |

```ts
export type JoinAck = { ok: true; mode: 'snapshot' | 'delta'; board: Board; role: Role; rev: number;
    elements: Element[]; members: MemberSummary[]; self: UserPublic; serverNow: number } | { ok: false; error: ApiErrorCode };
export type MutAck = { ok: true; rev: number; element?: Element; rebased?: boolean } | { ok: false; error: ApiErrorCode };
```
### Server → Client (whole room, sender included)

| Event | Payload | When |
|---|---|---|
| `element.created` | `{element, rev}` | create accepted |
| `element.updated` | `{element, rev}` | update accepted (full element, never a patch) |
| `element.deleted` | `{id, rev}` | delete accepted |
| `widget.aggregate` | `{aggregate}` | accepted `widget.respond`, or `widget.control` that resets responses |
| `presence.join` | `{connectionId, userId, name, color}` | peer joined room |
| `presence.leave` | `{connectionId}` | disconnect / leave / access revoked |
| `presence.cursor` | `{connectionId, userId, x, y}` | relayed to room except sender |
| `presence.selection` | `{connectionId, userId, elementIds}` | relayed except sender |
| `board.role_changed` | `{role}` | this user's role changed |
| `board.access_revoked` | `{}` | membership removed; server then `socket.leave(room)` |
| `board.renamed` | `{title, rev}` | title changed |

Join: no `sinceRev` → `mode:'snapshot'` with all live elements. `sinceRev ≤ boards.rev` → `mode:'delta'` with rows `rev > sinceRev` **including tombstones** (client drops `deleted`). `sinceRev > rev` → snapshot. Client always sets `rev = ack.rev`.

Update (LWW, decided): server applies every accepted patch regardless of `baseVersion`, sets `version = version + 1`, reports `rebased = baseVersion !== previousVersion`; never rejects a conflict — the broadcast carries the authoritative element. `data` merged shallowly, then serialised; serialised `data` ≤ 128 KB else `validation_error`.

Reconnect: `socket.io-client` auto-reconnects; on every `connect` `useBoardSocket` emits `board.join {boardId, sinceRev: rev}`; the delta covers the gap. Offline → banner + client-side mutation block (D7).

Authorization on every mutating event re-reads `board_members` (no cached role). Role change / removal iterates `io.in('board:<id>').fetchSockets()` filtered by `socket.data.user.id`.
## 9. Canvas math and interaction (`shared/canvas.ts`)

Viewport `{ tx, ty, k }` applied to a full-size container as `transform: translate(tx px, ty px) scale(k)` with `transform-origin: 0 0`.

```ts
export interface Vec2 { x: number; y: number }
export interface Viewport { tx: number; ty: number; k: number }
export interface Rect { x: number; y: number; w: number; h: number }
export type Handle = 'n' | 's' | 'e' | 'w' | 'ne' | 'nw' | 'se' | 'sw';
export const HANDLES: Handle[]; export const IDENTITY_VIEWPORT: Viewport;
export function screenToWorld(v: Viewport, sx: number, sy: number): Vec2;   // wx = (sx - tx) / k
export function worldToScreen(v: Viewport, wx: number, wy: number): Vec2;   // sx = wx * k + tx
export function clampZoom(k: number): number;                               // min(4, max(0.1, k))
export function zoomAt(v: Viewport, anchor: Vec2, nextK: number): Viewport;
export function zoomBy(v: Viewport, anchor: Vec2, factor: number): Viewport;
export function panBy(v: Viewport, dx: number, dy: number): Viewport;
export function fitRect(v: Viewport, target: Rect, size: {w: number; h: number}, padding?: number): Viewport;
export function normalizeRect(x1: number, y1: number, x2: number, y2: number): Rect;
export function rectsIntersect(a: Rect, b: Rect): boolean;
export function pointInRect(p: Vec2, r: Rect): boolean;
export function snap(value: number, grid?: number): number;                 // round(v/8)*8
export function scalePoints(points: number[], sx: number, sy: number): number[];
export function scaleRectFromHandle(start: Rect, handle: Handle, dxWorld: number, dyWorld: number, min: {w: number; h: number}): Rect;
export function isRectVisible(r: Rect, v: Viewport, size: {w: number; h: number}): boolean;
```

- Zoom anchored at cursor: `k2 = clampZoom(k * factor)`; `tx2 = ax - (ax - tx) * (k2 / k)`; `ty2 = ay - (ay - ty) * (k2 / k)` — the world point under `(ax, ay)` is invariant. `zoomAt` uses `factor = clampZoom(nextK) / k`.
- Wheel: `ctrlKey || metaKey` → `zoomBy(v, cursorScreen, Math.exp(-deltaY * 0.0015))`; otherwise pan `tx -= deltaX; ty -= deltaY` (`shift` swaps axes). Trackpad pinch arrives as ctrl+wheel → zoom.
- Keyboard zoom: `zoomBy(v, viewportCenter, k > 1 ? ZOOM_STEP : 1 / ZOOM_STEP)`.
- Fit: `k = clampZoom(min((W - 2p) / R.w, (H - 2p) / R.h))` (zero dims → `k = 1`); `tx = W/2 - (R.x + R.w/2) * k`; `ty = H/2 - (R.y + R.h/2) * k`; `p = 80`.
- Resize: `dxWorld = (screenX - startScreenX) / k`; per-handle application; clamp to `MIN_SIZE`; `snap()` unless `Alt`.
- Selection outline and handles render in screen space (`1/k` inverse scale): 1.5 px line, 9 px handles.

| Gesture | Trigger | Behaviour |
|---|---|---|
| Pan | `Space`+drag, middle drag, hand tool, two-finger wheel | `panBy` per pointer delta |
| Zoom | ctrl/meta+wheel, zoom buttons, `+`/`-`/`0` | anchored zoom |
| Select | click element | select; `shift`+click toggles |
| Marquee | drag on empty canvas (select tool) | live rect; on release select all intersecting |
| Move | drag selected element | all selected move; patches every `DRAG_PATCH_MS = 50` + final on release |
| Resize | drag handle (single selection) | `scaleRectFromHandle`; arrows/freehand use `scalePoints(sx=newW/oldW, sy=newH/oldH)` |
| Draw | pencil tool | sample ≥2 world px apart; on release create with bbox-normalised points |
| Arrow | arrow tool | drag start→end; `points=[0,0,dx,dy]`; create if length ≥8 px |
| Text edit | double-click sticky/text, or right after create | `<textarea>` overlay inside the transformed container, `Enter` newline, `Esc`/blur commits via `applyPatch`; emptied sticky is deleted |
| Delete | `Delete`/`Backspace` | tombstone selection |

Limits `MIN_ZOOM=0.1`, `MAX_ZOOM=4`, `ZOOM_STEP=1.2`. No rotation, aspect lock, ruler or minimap.

Shortcuts: `V` select, `H` hand, `S` sticky, `T` text, `R` rect, `O` ellipse, `A` arrow, `P` pencil, `Ctrl/Cmd+C` copy, `Ctrl/Cmd+V` paste at cursor, `Ctrl/Cmd+D` duplicate (+16/+16), `Ctrl/Cmd+A` select all, `Delete`/`Backspace` delete, `Esc` deselect/cancel edit, `Space` hold-to-pan, `+`/`-`/`0` zoom/fit, `Ctrl/Cmd+Shift+]` front, `Ctrl/Cmd+Shift+[` back. Inert while an input/textarea has focus.

Z-order: `Z_BASE = 1`; new `z = nextZ() = max(z) + 1`; front `max+1`; back `min-1`; `sortByZ` breaks ties by `id` ascending.
## 10. Element rendering

| Kind | Default (w×h) | Min (w×h) | Notes |
|---|---|---|---|
| sticky | 200×200 | 60×60 | font 16/22, padding 12, radius 4, shadow, text top-left |
| text | 320×48 | 40×24 | `fontSize` 12..96 (default 24), transparent background |
| shape | 160×160 | 20×20 | fill/stroke palettes, stroke width 0..8 |
| arrow | bbox of points | 8×8 | SVG line, `marker-end` arrowhead |
| freehand | bbox of points | 4×4 | SVG polyline, round caps |
| image | natural aspect at 320 wide | 40×40 | `object-fit: contain`, `draggable=false` |
| audio | 320×96 | 240×96 (fixed height) | title + native controls + duration |
| video | 480×270 | 160×90 | native controls, `preload="metadata"` |
| quiz | 420×360 | 360×300 | |
| flashcards | 320×260 | 300×220 | |
| wheel | 380×380 | 340×340 | |
| matching | 460×380 | 420×340 | |
| scramble | 400×300 | 380×260 | |
| timer | 260×160 | 240×140 | |

`MIN_SIZE`/`DEFAULT_SIZE` in `shared/elements.ts` are the machine-readable version of this table. Element root: `position:absolute; left:x; top:y; width:w; height:h;` rendered in `sortByZ` DOM order, no CSS `z-index`. Selection outline is drawn by `SelectionOverlay` in screen space, not per-element CSS. Text editing is a `<textarea>` (`resize:none; overflow:hidden; background:transparent`), never `contenteditable`.

Constants: `STICKY_COLORS = {yellow:'#fde68a',green:'#bbf7d0',blue:'#bfdbfe',pink:'#fbcfe8',orange:'#fed7aa',purple:'#ddd6fe'}`, `SHAPE_FILLS = ['#ffffff','#fde68a','#bbf7d0','#bfdbfe','#fbcfe8','#e5e7eb']`, `STROKE_COLORS = ['#111827','#dc2626','#2563eb','#16a34a','#f59e0b','#7c3aed']`, `PRESENCE_COLORS` (8 hexes), `GRID_SIZE = 8`, `CURSOR_THROTTLE_MS = 50`, `MAX_UPLOAD_BYTES = 200*1024*1024`, `MAX_ELEMENTS_PER_BOARD = 2000`, `WHEEL_DURATION_MS = 3200`.
## 11. Client store shapes (owned by [B], consumed by [C]/[D])

```ts
// client/store/boardStore.ts
export interface BoardStore {
  boardId: Id | null; board: Board | null; role: Role | null; rev: number;
  elements: Record<Id, Element>; selectedIds: Id[]; editingId: Id | null;
  connection: 'offline' | 'connecting' | 'online';
  status: 'idle' | 'loading' | 'ready' | 'error'; error: ApiErrorCode | null;
  clockOffsetMs: number; serverNow(): number;   // offset set in applyJoin from ack.serverNow
  load(boardId: Id): Promise<void>;
  applyJoin(ack: Extract<JoinAck, { ok: true }>): void;
  upsertElement(el: Element, rev?: number): void;   // ignores payloads with rev < current rev for that id
  removeElement(id: Id): void;
  setSelection(ids: Id[]): void; toggleSelection(id: Id): void; clearSelection(): void;
  setEditing(id: Id | null): void;
  createElementAt(kind: ElementKind, world: Vec2, seed?: Partial<Element['data']>): Id;
  patchElement(id: Id, patch: ElementPatch): void;  // optimistic + emit element.update
  deleteSelected(): void; duplicateSelected(): void; copySelected(): void; pasteAt(world: Vec2): void;  // >1 element → POST /elements/batch
  bringToFront(ids: Id[]): void; sendToBack(ids: Id[]): void;
  setConnection(c: BoardStore['connection']): void;
}
export const useBoardStore: UseBoundStore<StoreApi<BoardStore>>;
export const selectSortedElements: (s: BoardStore) => Element[];
export const selectSelectedElements: (s: BoardStore) => Element[];

// client/store/viewportStore.ts
export interface ViewportStore { tx: number; ty: number; k: number; set(v: Viewport): void;
  panBy(dx: number, dy: number): void; zoomAt(anchor: Vec2, factor: number): void;
  zoomTo(k: number, anchor?: Vec2): void; fitAll(elements: Element[], size: {w: number; h: number}): void; reset(): void }

// client/store/presenceStore.ts
export interface Peer { connectionId: string; userId: Id; name: string; color: string; x: number | null; y: number | null; elementIds: Id[] }
export interface PresenceStore { peers: Record<string, Peer>; selfConnectionId: string | null;
  join(p: Omit<Peer, 'x' | 'y' | 'elementIds'>): void; leave(connectionId: string): void;
  cursor(connectionId: string, x: number, y: number): void; selection(connectionId: string, ids: Id[]): void; reset(): void }

// client/store/authStore.ts
export interface AuthStore { user: UserPublic | null; status: 'unknown' | 'authenticated' | 'anonymous';
  me(): Promise<void>; login(email: string, password: string): Promise<void>;
  register(email: string, name: string, password: string): Promise<void>; logout(): Promise<void> }

// client/store/uiStore.ts
export interface UiStore { tool: Tool; setTool(t: Tool): void;
  mediaDialog: { kind: 'image' | 'audio' | 'video'; mode: 'upload' | 'record' } | null;   // 'record' only for audio|video
  openMediaDialog(kind: UploadKind, mode: 'upload' | 'record'): void; closeMediaDialog(): void;
  widgetPickerOpen: boolean; setWidgetPickerOpen(open: boolean): void;
  shareDialogOpen: boolean; setShareDialogOpen(open: boolean): void;
  participantsOpen: boolean; setParticipantsOpen(open: boolean): void;
  toasts: { id: string; message: string; tone: 'info' | 'error' }[];
  pushToast(message: string, tone?: 'info' | 'error'): void; dismissToast(id: string): void }
```
## 12. Auth, sessions, CSRF

- Password (`server/auth/password.ts`): scrypt `N=16384, r=8, p=1`, 16-byte random salt, 64-byte key, stored `scrypt$16384$8$1$<saltB64>$<hashB64>`; verify with `timingSafeEqual`. Minimum 8 chars.
- Session: token `randomBytes(32).toString('base64url')` (43 chars); row stores `sha256(token)` hex. Cookie `sid`: `httpOnly`, `sameSite:'lax'`, `secure: config.cookieSecure`, `path:'/'`, `maxAge` 30 days. Sliding renewal in `userFromRequestCookie`: if expiry < 15 days away, extend to now + 30 days. Logout deletes the row — opaque tokens make revocation immediate.
- `server/auth/session.ts`: `createSession`, `resolveSession`, `destroySession`, `setSessionCookie`, `clearSessionCookie`, `userFromRequestCookie`.
- CSRF (D15): global `onRequest` hook — for non-`GET`/`HEAD`, a present `Origin` must equal `http(s)://<Host>` (`X-Forwarded-Host` aware); JSON endpoints reject other content types with 415. No tokens.
- OAuth extension point: a future provider adds `user_identities(user_id, provider, subject)` + one route; sessions stay provider-agnostic, so nothing else changes.
## 13. UI layout and routes

| Route | Page | Content |
|---|---|---|
| `/login` | LoginPage | email+password, register link, error banner |
| `/register` | RegisterPage | email, name, password, login link |
| `/boards` | BoardsPage | board cards (title, role badge, member count, updated), "New board", empty state |
| `/b/[boardId]` | BoardPage | board chrome (§13.1) |
| `/invite/[token]` | InvitePage | preview; anonymous → login/register with `?next=/invite/<token>`; accept |
| `*` | — | redirect `/boards` |

Guard: `/boards` and `/b/:boardId` need `authStore.status === 'authenticated'`; `unknown` → full-page `<Spinner/>`; anonymous → `<Navigate to="/login?next=…"/>`.
### 13.1 Board chrome

- **Top bar (48 px)**: back link, inline title (teacher only, Enter commits via `PATCH`), avatar stack + participant count, "Share" (teacher), connection pill (`Online`/`Reconnecting…`).
- **Left toolbar (48 px)**: `MousePointer2` select, `Hand` pan, `StickyNote` sticky, `Type` text, `Square` shape (popover `Square`/`Circle`/`Triangle`/`Diamond`), `ArrowUpRight` arrow, `Pencil` freehand, `Image` image upload, `Music` audio menu (Upload file / Record audio), `Video` video menu (Upload file / Record webcam), `Puzzle` widget picker. Each has `title` + `aria-label`; active tool highlighted.
- **Right inspector (280 px, collapsible)**: hidden when nothing is selected; single selection → kind fields (§13.2); multi-selection → "N elements" + delete/duplicate/front/back only. **Settings apply live**: number fields (including spinner arrows), text fields, selects and swatches patch on every change; widget settings use the coalescing `emitWidgetControlLive` queue. Blur/Enter are only a final flush, never the first commit.
- **Bottom-left zoom controls**: `−`, `100%`, `+`, `Maximize` (fit all).
- **Bottom-right**: presence avatars (5 + overflow) → ParticipantsPanel.
- **Overlays**: ShareDialog, ParticipantsPanel, WidgetPicker, MediaDialog, toasts top-centre.
### 13.2 Inspector fields per kind

| Kind | Fields |
|---|---|
| sticky | 6 colour swatches, text area, z-order actions, delete/duplicate |
| text | font size 12..96, align segmented, `STROKE_COLORS` swatches |
| shape | shape select, fill swatches, stroke swatches, stroke width 0..8 |
| arrow | stroke colour, width 1..8, arrowhead `end|both|none` |
| freehand | stroke colour, width 1..12 |
| image | x/y/w/h numbers, alt text, "Replace" (MediaDialog image mode) |
| audio/video | title, read-only duration, x/y/w/h numbers, "Replace" |
| quiz | title; questions editor (add/remove/reorder, prompt, 2..6 choices, correct radio); teacher controls (prev/next arrows, reset) |
| flashcards | title; cards editor (front/back add/remove/reorder); teacher controls |
| wheel | title; segments editor (2..16); spin/reset |
| matching | title; pairs editor (2..12); shuffle/reset |
| scramble | title; items editor (mode, prompt, answer); next/reset |
| timer | title; duration 5..3600; start/pause/reset |

ShareDialog: member list (avatar, name, email, role select, remove — teacher only, board creator row immutable); "Invite by email" (email + role + Send → `POST /members`); "Create invite link" (role + expiry `Never|1 hour|24 hours|7 days` + Create → copyable URL); active links (role, uses/max, expiry, Revoke).
## 14. Presence / awareness

- Identity per **socket connection** (`connectionId = socket.id`), so two tabs of one user are two cursors.
- Colour `presenceColor(userId) = PRESENCE_COLORS[sumOfCharCodes(userId) % 8]` — same result on client and server.
- Cursor: `cursor.move` in world coords, throttled to `CURSOR_THROTTLE_MS = 50` with a trailing flush; server relays to the room except sender; `<PresenceLayer>` maps with `worldToScreen` and renders an arrow + name pill.
- Selection: sent on selection change only (≤200 ids), not per drag tick.
- ParticipantsPanel: one row per connection (name, colour dot, "you" badge). Cursors expire client-side after 30 s without an update and on `presence.leave`.
- `cursor.move` is dropped when `connection !== 'online'`.
## 15. Media: upload, audio recording, webcam recording

`client/media/MediaDialog.tsx`, opened through `uiStore.mediaDialog`:

- **Upload**: drop zone or picker with the kind's `accept`; client-side 200 MB pre-check; on success create the element at viewport centre with `data.uploadId/url/title/source:'upload'` plus measured `durationMs` (audio/video `loadedmetadata`) or `naturalW/naturalH` (image).
- **Record audio**: `getUserMedia({audio:true})` + `MediaRecorder` with the first supported of `audio/webm;codecs=opus`, `audio/webm`, `audio/mp4`; elapsed timer; Stop → Blob → upload as `kind:'audio'`, `source:'recording'`, title `Recording <HH:MM>`.
- **Record video**: `getUserMedia({video:true,audio:true})`, muted live preview, mime preference `video/webm;codecs=vp9`, `video/webm`, `video/mp4`, `videoBitsPerSecond: 2_500_000`.
- Errors: permission denied → toast "Microphone/Camera access denied"; `MediaRecorder` unsupported → "Recording is not supported in this browser" (upload still available); oversize → toast before any request.
- Playback: native `controls`; starting one media element pauses all others on the board. URLs are `/uploads/<file>`; `Range` requests are served natively.
## 16. Widget specs

All widgets render inside `WidgetFrame` (title bar; control strip only when `can(role,'widget:control')`) and share their base chrome from `client/widgets/widgetBase.tsx`: `WIDGET_KIND_META`, `controlSpecs` (kind controls + the shared Reset), `useWidgetControl`, `WidgetScore` (`Score: s/m` + `WidgetDoneMark`) and `WIDGET_CONTROL_ERROR_TEXT`. The old teacher-only aggregate footer is gone; aggregates still exist in data/socket, `expected` = students on the board. Invalid actions are disabled client-side and rejected server-side with `409 conflict`. See "Design guidelines (Miro-like)" in AGENTS.md: plain clean chrome, no pill-shaped labels, no emoji icons, neutral palette with red/green/blue reserved for wrong/correct/selected.
### 16.1 Quiz (`quiz`)

- Data: `{title, questions[], phase, currentIndex}`.
- Live on creation (`phase` starts `running`; legacy `idle`/`finished` treated as running). Controls: **Next** (`running`, index+1 clamped at the last question), **Reveal** (`running→revealed`), **Reset** (`→running`, index 0, `round+1`, `sideEffect:'delete-responses'`).
- Participant: the card shows the current question inline; each click upserts one `questionId` answer (`widget.respond`, `round=0`), the server verdict highlights right/wrong and a **Next question** button appears (no automatic advance). Teachers answer like students; only students (`expected`) count toward the aggregate.
- Scoring: `score = count(correct)`, `maxScore = questions.length`, stored per `(elementId,userId,round=0)` in `widget_responses.payload`.
- Footer: the participant's own score (`Score: s/m` via shared `WidgetScore`) is always drawn in the footer, live from the per-question verdicts; once every question is answered a custom green check in the control-icon style appears next to it. Once a question is answered, the picked wrong choice is red and the correct choice is green (even when it was not picked). The old teacher aggregate footer (`responded/expected · avg · perfect`) is gone for all widgets.
### 16.2 Flashcards (`flashcards`)

- Data: `{title, cards[], order, index, flipped}`.
- Controls: **Next**, **Prev** (wrap), **Flip**, **Shuffle** (server Fisher–Yates over `crypto.randomInt`, `index=0`, `flipped=false`), **Edit** (inspector).
- Student: identical card; flipped state shared (screen-share friendly). No responses, no scoring.
- Render: front/back centred 24 px on a card ≥60% height; flip is a 250 ms opacity crossfade.
### 16.3 Wheel (`wheel`)

- Data: `{title, segments[2..16], spinId, spinAt, durationMs: 3200, rotationDeg, resultIndex}`.
- **Spin** (server): `resultIndex = pickWheelIndex(n, cryptoRandom)`; `rotationDeg = wheelTargetRotation(prev, resultIndex, n, 4)`; `spinId = newId()`; `spinAt = now`; broadcast as `element.updated`.
- `wheelTargetRotation(prevDeg,i,n,turns)`: `seg=360/n`; `target=(360-(i*seg+seg/2)%360)%360`; `delta=((target-(prevDeg%360))+360)%360`; return `prevDeg + 360*turns + delta`. Segment `i` spans `[i*seg,(i+1)*seg)` clockwise from 12 o'clock; the pointer is at 12 o'clock.
- Client: one SVG/conic wheel; on `rotationDeg` change apply `transform: rotate(deg)` with `transition: transform 3200ms cubic-bezier(.15,.6,.25,1)`; no local spin state, so late joiners land identically.
- Result label `segments[resultIndex]` shows when `serverNow() >= spinAt + durationMs`, else "Spinning…". Reset clears `resultIndex`/`spinAt`, keeps `rotationDeg` (no jump).
### 16.4 Matching pairs (`matching`)

- Data: `{title, pairs[2..12], round, leftOrder, rightOrder, phase}`.
- Live on creation. Controls: **Shuffle** (increments `round`, clears that round's responses, shuffles both orders, `sideEffect:'new-round'`), **Reset** (new round, `running`, shuffled, `sideEffect:'new-round'`).
- Participant: the card shows two columns in `leftOrder`/`rightOrder`; clicking a left item highlights only that left item (right items share pair ids, so the selection ring must not leak across columns), then a right item → `matching.attempt {leftId, rightId}` (open to every member). The footer shows `Score: solved/total` with the completion tick; the old "X of Y pairs solved" line is removed. A correct pair is appended to `data.resolved` and both sides turn green and become unclickable; a wrong pair sets `data.lastAttempt = {leftId, rightId, correct:false, at}` and flashes red on every client for 1 s, then clears so the pair can be retried.
- Scoring: there is no submit; `data.resolved` is the solved count (`maxScore = pairs.length`).
### 16.5 Word scramble / gap-fill (`scramble`)

- Data: `{title, items[1..20], index, phase}`.
- Live on creation. Controls: **Next** (index+1, last → `revealed`), **Reveal** (shows `answer`), **Reset** (`running`, index 0, `round+1`, `sideEffect:'delete-responses'`).
- Student sheet for `items[index]`: `scramble` → tiles from `scrambleTiles(prompt, rng)` (split on spaces, shuffled client-side; tap to append/remove; answer = joined tiles); `gapfill` → `<input>` with `___` rendered as a blank slot.
- Scoring: `normalizeAnswer(s) = s.toLowerCase().trim().replace(/\s+/g,' ').replace(/[.,!?;:]$/,'')`; per item 1/0; `maxScore = items.length`.
- Footer: `Score: correct/total` via `WidgetScore` (completion tick when all items are solved).
### 16.5b Fill the gaps (`fill-gaps`)

- Data: `{title, template, phase: "idle"|"running", entries?, checks?, maxAttempts?, round?}` (legacy `idle`/`finished`/`revealed` normalize to `running`).
- Template syntax: `___` is a blank, `___(answer)` carries its answer; blanks are numbered `b1…` left to right by `fillGapsBlanks(template)`.
- Live on creation (`running`; legacy `idle`/`finished`/`revealed` treated as running). Controls: **Reset** (clears entries/checks, `round+1`, `sideEffect:'delete-responses'`), template edits via `fill-gaps.setTemplate` (also clears and `delete-responses`), attempt limit via `fill-gaps.setMaxAttempts` (1..10, inspector `NumberField`; new widgets default to 3, older elements without the field keep one try; changing it re-evaluates locks without dropping entries/history).
- Participant: inline shared inputs on the card (`data.entries`) visible to teacher and students in realtime via `fill-gaps.input`; pressing Enter runs `fill-gaps.check`, which records `data.checks[blankId] = {correct, answer, at, attempts?, history?}`. A wrong answer keeps the field editable until the attempts run out; each check appends `{value, correct}` to `history` (oldest first, capped at 10). A blank locks when correct or out of attempts (`isFillGapsBlankLocked`). A hint listing the previous answers pops directly above that field for 3 s after a wrong check (and on hover for any checked field); it is portalled to the body and scaled with the canvas zoom (`viewportStore.k`). Footer shows `Score: correct/blankCount` (done when every blank is correct). Reset/template edits clear entries and checks.
- **Server redaction**: students always receive `fillGapsPrompt(template)` (answers stripped); a blank's `answer` is stripped from `checks` while it can still be retried and kept once the blank is locked (correct or out of attempts) for the hint. Teachers see the full template and all answers.

### 16.6 Countdown timer (`timer`)

- Data: `{title, durationSec 5..3600, running, endsAt, remainingMs}`.
- Controls: **Start** (`running=true`, `endsAt = now + (remainingMs > 0 ? remainingMs : durationSec*1000)`), **Pause** (`remainingMs = max(0, endsAt-now)`, `running=false`, `endsAt=null`), **Reset** (`remainingMs = durationSec*1000`, `running=false`, `endsAt=null`), **Set duration** (also resets).
- Display: `remaining = running ? max(0, endsAt - serverNow()) : remainingMs`, `formatDuration` → `mm:ss` (`h:mm:ss` past an hour); red `#dc2626` under 10 s; at 0 shows "Time's up" and stops. No audio.

`applyWidgetAction(kind, data, action, ctx: {now, rng})` returns `{data, sideEffect: 'delete-responses' | 'new-round' | null}` or throws `WidgetActionError` (service maps it to `409 conflict`). It never touches geometry/version/rev; `applyWidgetControl` wraps the result into `updateElementAsUser({data})`.
## 17. Loading, empty, error states

| Surface | Loading | Empty | Error |
|---|---|---|---|
| BoardsPage | 3 skeleton cards | "No boards yet — create your first board." + button | inline banner + Retry |
| BoardPage | full-screen spinner, then `fitAll` on first snapshot | toolbar hint "Pick a tool and click the canvas" | `not_found`/`forbidden` → "Board not found or you lost access" + back link |
| Join/reconnect | pill "Connecting…" | — | 3 failed attempts → banner "Connection lost" + Reload |
| Inspector | — | "Select an element to edit" | field-level message |
| ShareDialog | spinner in list | "Only you have access" | inline per-action error ("No account with that email") |
| MediaDialog | upload spinner | "Drop a file here or browse" | toast per §15 |
| Widget inputs | — | empty deck/question list → "No questions yet." | conflict → "This round has changed" |
| InvitePage | spinner | — | expired/revoked/exhausted → "This invite link is no longer valid" |

Offline (`connection !== 'online'`): top banner "Reconnecting…", toolbar/inspector mutations disabled, pan/zoom still work.
## 18. Vitest test list

| File | Asserts |
|---|---|
| `shared/canvas.test.ts` | `screenToWorld`/`worldToScreen` round-trip for k∈{0.1,1,4}; `zoomAt` keeps the anchor's world point invariant (≤1e-9) at both zoom bounds; `clampZoom` maps 0.001→0.1 and 10→4; `fitRect` centres content within bounds; `normalizeRect` handles inverted drags; `scaleRectFromHandle` for all 8 handles respects `min` and only `w`/`nw`/`sw` handles move `x`; `scalePoints` maps a line proportionally; `snap` rounds to 8 px; `rectsIntersect` false for edge-adjacent, true for overlap |
| `shared/elements.test.ts` | `createElement` yields kind-correct defaults, `version=1`, `deleted=false`, `z=max+1`; `validatePatch` rejects non-finite geometry, unknown top-level keys, `data` >128 KB; `applyPatch` shallow-merges `data` and clamps to `MIN_SIZE`; `sortByZ` orders by z then id; `duplicateElement` gives a fresh id at +16/+16 with z+1 |
| `shared/permissions.test.ts` | the full 2 roles × 13 actions matrix; `teacher` passes everything except `widget:respond`; `student` edits elements/uploads/answers but fails admin+control; `null` fails all; `assignableRoles() = ['student','teacher']` |
| `shared/invite.test.ts` | `isValidInviteToken` accepts a 43-char base64url string, rejects 42/44 chars and `+`/`/`; `inviteMaxUses` 1 for email, 50 for link; `isInviteUsable` → `expired` at `now>=expiresAt`, `exhausted` at `uses>=maxUses`, `revoked` takes precedence, `ok` for a fresh `expiresAt=null` link |
| `shared/widgets.test.ts` | quiz scoring counts only correct answers with `maxScore=questions.length`; `normalizeAnswer` lowercases, collapses spaces, strips trailing punctuation; matching scores exact id pairs and ignores duplicates; scramble per-item 1/0; `pickWheelIndex(n,rng)` ∈ [0,n-1] for rng∈{0,0.999}; `wheelTargetRotation` puts segment `i` centre at 0 mod 360 for n∈{2,6,16} and is monotonic; flashcards wrap order/index; `quiz.reset` yields `sideEffect:'delete-responses'`; `quiz.next` while `idle` throws |
| `server/auth/password.test.ts` | hash/verify round-trip; wrong password false; same password hashes differently (salt); malformed stored hash returns false instead of throwing |
| `server/lib/uploadStore.test.ts` | extension comes from the mime allowlist not the client name (`../../x.mp4` → `<uuid>.mp4`); disallowed mime → `unsupported_media_type`; empty filename still yields `<uuid>.<ext>` |
| `server/lib/objectStore.test.ts` | keys are board-namespaced; S3 error classification (404/416); streaming put/range get/prefix delete against RustFS; oversized stream aborts with `UploadTooLargeError` and leaves no object |
| `server/db/migrations.test.ts` | running `MIGRATIONS` twice on `:memory:` is a no-op; all 8 tables exist; `bumpRev` yields 1,2,3 per board independently; an element written at rev 3 appears in `listElementsSince(2)` |
| `server/realtime/presence.test.ts` | `PresenceRegistry` add/remove by connectionId; two connections of one user both listed; cursor updates overwrite; removed connections absent from `list()` |
| `client/store/boardStore.test.ts` | delta application: a tombstone payload removes the id; a lower-rev payload does not overwrite a higher-rev element; `rev` advances to the ack value; `deleteSelected` clears selection; `pasteAt` offsets by the cursor with relative layout preserved |

`pnpm test` runs vitest only (no browser, no server). Server tests use `new DatabaseSync(':memory:')`.
## 19. Permission matrix

| Action | teacher | student |
|---|---|---|
| `board:read` | yes | yes |
| `board:rename` | yes | no |
| `board:delete` | yes | no |
| `board:share` | yes | no |
| `member:manage` | yes | no |
| `invite:manage` | yes | no |
| `element:create` | yes | yes |
| `element:update` | yes | yes |
| `element:delete` | yes | yes |
| `element:lock` | yes | no |
| `upload:create` | yes | yes |
| `widget:control` | yes | no |
| `widget:respond` | yes | yes |

`Role | null` → all false. `ROLE_RANK = {student:0, teacher:1}`; `roleAtLeast` compares ranks. Every board has a creator (`boards.owner_id`) who holds the `teacher` role; any element can carry `data.locked = true`, toggled by `element:lock` (teacher only) and redacted from students; the creator cannot be demoted or removed (`409 conflict`), other members carry `teacher` or `student` and both are assignable. Legacy `owner/editor/viewer` rows are migrated at boot (`migrateLegacyRoles`). A student may edit every non-widget element; widget markup/answer keys are gated by `widget:control`.
## 20. Seed data (`scripts/seed.ts`)

Idempotent: delete board `seed-board` (cascade) and the three fixed emails, then recreate. Deterministic ids (`seed-user-teacher`, `seed-board`, `seed-el-1`…), `version=1`, ascending `rev`. Prints credentials and the invite URL.

| Entity | Values |
|---|---|
| users | `teacher@example.com`/`teach1234` "Ms. Rivera"; `student@example.com`/`learn1234` "Alex Chen"; `student2@example.com`/`learn1234` "Mia Park" |
| board | `seed-board`, "Present Simple — Unit 3", creator `Ms. Rivera` (teacher), `rev` = element count |
| members | teacher (teacher), student (student), student2 (student) |
| invite | role `student`, `email=null`, `expiresAt=null`, `maxUses=50`, plaintext token printed (hashed at rest) |
| elements | `text` title (x 0, y −120, w 640, h 60, fontSize 40); 3 stickies (yellow/green/blue); 1 rect shape; 1 arrow; quiz (3 questions × 3 choices, `idle`); flashcards (5 cards); wheel (6 segments: Alex, Mia, Sam, Nora, Leo, Ivy); matching (5 pairs, `idle`); scramble (3 items: 1 scramble, 2 gapfill, `idle`); timer (`durationSec=300`, `remainingMs=300000`, `running=false`) — all on the 8 px grid in one horizontal band |
## 21. Acceptance checklist per slice

**[A] server-auth-db** — `pnpm db:reset && pnpm seed && pnpm dev:server`
1. `curl -s localhost:3000/api/health` → `{"ok":true}`; `sqlite3 data/app.db '.tables'` lists all 8 tables.
2. Register → 201 + `Set-Cookie: sid=…; HttpOnly; SameSite=Lax`; duplicate email → 409 `email_taken`; `/auth/me` with cookie → user, without → 401.
3. Wrong password → 401 `invalid_credentials`; 10 wrong attempts → 429.
4. `pnpm seed` prints 3 users + invite URL; `GET /api/invites/<token>` → preview; accepting as `student2` → 409 `already_member`; as a fresh user → 200 + student.
5. Teacher `POST /members` unknown email → 404, `student@example.com` → 201; `DELETE /members/:ownerId` → 409; a non-member `POST /elements/batch` → 403.
6. `curl -F file=@x.mp3 -F kind=audio …/uploads` → 201 with `/uploads/<uuid>.mp3`; `curl -I` that URL → 200 + `Accept-Ranges: bytes`; a `.exe` → 415.
7. `pnpm db:reset` removes DB + `-wal`/`-shm`; next boot recreates the empty schema.

**[B] client-shell** — `pnpm dev`
1. `/` redirects by auth state; `/boards` anonymous → `/login?next=/boards`.
2. Register → `/boards` empty state; create board → `/b/<id>`; top-bar rename survives reload.
3. ShareDialog: add existing user by email → listed; role change and remove work; invite link created, copyable, listed with uses/expiry, revocable.
4. Invite URL in a private window → login → accept → board opens with the invited role.
5. Revoked member's open tab → toast + redirect to `/boards`.
6. Toolbar switches tools (highlighted); zoom shows `100%`, clamps at `10%`/`400%`; Fit centres content.
7. Inspector shows kind-correct fields for sticky vs shape vs quiz; multi-select shows the summary panel.
8. `pnpm test` → `boardStore.test.ts` green.

**[C] canvas-core** — `pnpm dev`
1. Create stickies/text/shapes/arrows/freehand by tool + drag; each lands at the drop point and survives reload.
2. Wheel pans; ctrl+wheel zooms around the cursor (point under cursor fixed); `+`/`-`/`0` work; clamps at 10% and 400%.
3. Space-drag, middle-drag and hand tool all pan.
4. Move multiple selected elements together; marquee selects only intersecting elements; shift-click toggles.
5. 8 handles on a single selection; sticky cannot shrink below 60×60; `Alt` disables snapping.
6. Double-click sticky → textarea; Escape commits; emptying a sticky deletes it.
7. Copy/paste at cursor preserves relative layout; duplicate offsets +16/+16; Delete removes; front/back reorder paint.
8. Upload image, audio and video → inline playback; record audio → new element plays; webcam clip plays.
9. `shared/canvas.test.ts` + `shared/elements.test.ts` green.

**[D] widgets** — `pnpm dev`, two tabs (teacher + student)
1. All 6 widgets add from the picker and render framed with their title.
2. Quiz: Q1 is live; picking a choice shows right/wrong and a Next question button; the teacher's prev/next arrows move between questions in both tabs.
3. Wheel: Spin in tab A → same final angle and result label in tab B; label appears only after 3.2 s; student sees no controls.
4. Flashcards: Next/Prev/Flip/Shuffle match across tabs.
5. Matching: clicking a left then right item checks the pair immediately — green and locked when right, red flash for 1 s when wrong.
6. Scramble: tiles reorder and submit for a score; next past the last item shows the answer state.
7. Timer: start 60 s → both count down; Pause freezes both at the same value; Reset → 60 s; under 10 s red; reaches "Time's up".
8. Student can answer but has no teacher controls; a student's raw `widget.control` → `{ok:false,error:'forbidden'}`.
9. `shared/widgets.test.ts` green.

**[E] realtime-permissions-tests** — `pnpm dev`, two tabs
1. Both tabs show the peer cursor + name pill; 60 Hz movement yields ≤20 `cursor.move` sends per second.
2. Create/move/delete in one tab appears in the other within ~100 ms; deletions disappear.
3. Closing a tab removes its cursor and participant row within 1 s.
4. In tab B `socket.disconnect()` then `connect()` → ack `mode:'delta'` with the last seen `sinceRev`; missed changes appear; a fresh join gets `mode:'snapshot'`.
5. A socket without a cookie is rejected with `unauthenticated`.
6. Student `element.create` succeeds; after removing a student, its next mutation fails and `board.access_revoked` arrives.
7. Owner removes a member → that tab gets `board.access_revoked`, leaves the room, and receives no further events.
8. `shared/permissions.test.ts`, `shared/invite.test.ts`, `server/realtime/presence.test.ts` green.
## 22. Non-goals (explicit)

Comments/threads, WebRTC calls, template marketplace, PDF export, mobile apps, offline mode, CRDT/OT, SSO/OAuth (extension point only), undo/redo, rotation, minimap, ruler, grouping, tables/charts, email delivery, multi-instance clustering (single process owns SQLite + Socket.IO).
