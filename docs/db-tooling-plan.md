# DB tooling plan: Kysely, SQL migrations, JSON Schema routes, pool hardening

Status: plan only (nothing implemented yet). Target: keep the current hand-written SQL model,
add type safety at the edges, replace the replay-the-whole-schema migrator and shrink manual
request validation.

## 1. Where we are

- `server/db/` — 14 modules, ~1.3k lines, ~40 parameterised queries over `pg.Pool`.
- Hot paths are **atomic CTE statements**: `bump rev + insert elements`, compare-and-swap on
  `elements.version`, `jsonb_to_recordset` batch insert, `ON CONFLICT`, soft-delete filters.
- Row → domain mapping is hand-written (`rowToElement`, `rowToBoard`, `rowToUpload`), and is
  covered by integration tests on a real Postgres (`server/app.test.ts`, `account.test.ts`,
  `boardSocket.test.ts`, `migrations.test.ts`).
- Schema lives in one `SCHEMA_SQL` string replayed on every boot; later columns are added with
  `DO $$ IF NOT EXISTS (information_schema.columns …) THEN ALTER TABLE …` blocks. No applied
  migration history, no ordering, no drift detection, no rollback.
- Request bodies are validated by ad-hoc helpers (`requireString`, `validateData`, per-service
  checks); Fastify's schema pipeline is not used.
- `pg.Pool` has no `error` listener and no statement/idle timeouts.

## 2. Choices

### Query builder: Kysely

Why Kysely over Prisma/TypeORM/Drizzle/Knex:

- **Works on top of the existing `pg.Pool`** (`PostgresDialect`). No query engine, no codegen,
  no runtime schema client; the `Queryable` abstraction (`pool` or transaction client) stays.
- **Typed schema in TS** (`interface Database { boards: BoardsTable; elements: ElementsTable; … }`)
  gives column-level autocompletion and compile-time errors for simple CRUD (`selectFrom`,
  `insertInto`, `updateTable`, `deleteFrom`).
- **Escape hatch is first-class**: `sql` tagged templates for the CTE statements we already rely
  on — so the hot path keeps the exact SQL and the exact query count, while parameters remain
  bound.
- **Its own migrator** (`Migrator` + `MigrationProvider`) is part of the same package, so the
  builder and migrations stay in one dependency — the "knex + its migrator" pairing without
  Knex's legacy API. Migrations are tracked in a `kysely_migration` table.
- Small dependency (~no native deps), runs in Node and in the Docker runtime image unchanged.

Knex/Drizzle alternatives were considered: Knex drags a legacy query DSL and weak typings;
Drizzle is good but its recommendation is its own CLI/schema DSL, which duplicates the SQL we
already want to keep for CTEs; Prisma/TypeORM are out (query engine / raw escape covers all hot
paths anyway).

### Migrator: Kysely Migrator + plain `.sql` files

- Directory `server/db/migrations/NNNN_<name>.sql` (e.g. `0001_init.sql`,
  `0002_board_soft_delete.sql`).
- A ~30-line `MigrationProvider` reads the directory, sorts by filename and returns
  `{ up, down }` where each runs the file through `sql.raw` in a transaction; `down` optional
  (forward-only is acceptable, `down` files only where a safe inverse exists).
- `pnpm run db:migrate` (new script, `node --import tsx scripts/migrate.ts`) runs
  `migrator.migrateToLatest()`; `applyMigrations()` in `server/db/index.ts` calls the same
  function at boot (keeps tests and `pnpm start` working unchanged).
- `migrator.migrateToLatest()` is a no-op once applied; `kysely_migration` records name +
  timestamp; tests can assert pending migrations are empty after boot.
- **dbmate** was considered; it would add a Go binary to the Docker image. The Kysely migrator
  gives the same numbered-SQL workflow with no extra runtime artifact.

#### Converting the current `SCHEMA_SQL`

1. Freeze today's schema (tables, indexes, the legacy `cloze → fill-gaps` data fix) into
   `0001_init.sql` with `CREATE TABLE IF NOT EXISTS` / `CREATE INDEX IF NOT EXISTS` and the
   DO-blocks that add `email_verified_at`, `avatar_key`/`avatar_updated_at`, `deleted_at`.
2. On boot: if `kysely_migration` is empty **and** `boards`/`users` already exist, insert
   `0001_init` as applied (baseline stamp) before running `migrateToLatest()`. Fresh databases
   simply run `0001_init` and get stamped by the migrator.
3. Delete `SCHEMA_SQL` and the `DO $$ … information_schema` blocks; new changes are new files.
4. Keep the migration test: fresh schema applies from zero; re-running is a no-op; a simulated
   pre-baseline schema is stamped and not re-created.

### Typed query conversion (incremental)

- Define `Database` interfaces in `server/db/schema.ts` (one per table, matching the SQL
  columns; JSONB columns typed as `Record<string, unknown>` / domain types via helpers).
- Phase A: replace `pool`/`query`/`queryOne` usage in simple modules (`sessions`, `users`,
  `invites`, `verificationCodes`, `emailChangeCodes`, `identities`, `uploads`, `members`) with
  Kysely builders. Keep return types and exported function signatures identical — callers and
  tests do not change.
- Phase B: `boards.ts`, `elements.ts`, `widgetResponses.ts` — simple selects via Kysely;
  bump/insert CTEs, CAS updates and `jsonb_to_recordset` stay as `sql` templates inside
  `db.executeQuery(compiled)` / `sql<…>` so the query count and SQL shape are unchanged
  (`docs/scaling-realtime.md` depends on it).
- Remove manual string concatenation entirely (already true) and keep parameter binding via
  Kysely `sql` values.
- `withTransaction` becomes `db.transaction().execute(async (trx) => …)`.
- Exit criterion: `rg '\.query\(' server/db` only in the Kysely adapter and migration runner.

### Transactions and pools

- `pool.on("error", (err) => log.error(...))` so a dead idle connection never crashes the
  process.
- Connection options: `statement_timeout` (default 10s, env `DATABASE_STATEMENT_TIMEOUT_MS`),
  `idle_in_transaction_session_timeout` (default 30s), `application_name=brdysch`.
- Pool sizing from env (`DATABASE_POOL_MAX`, default 10), log slow queries above 200 ms.

## 3. JSON Schema on routes

- Add `@fastify/type-provider-typebox` + `@sinclair/typebox` (Fastify v5 compatible). Schemas
  attached to route options (`schema: { body, params, querystring, response }`).
- Shared TypeBox schemas in `shared/schemas.ts` mirroring `shared/types.ts` where useful
  (board titles, ids, element patch, widget payloads), server-only ones inline per route file.
- Fastify rejects invalid bodies/params with 400 before the handler; the custom `setErrorHandler`
  maps validation errors to our `{ error: { code: "validation_error", message } }` shape (or
  `unsupported_media_type` for wrong content-type), keeping the existing client contract.
- Business/cross-field validation stays in services (`requireUser`, membership checks,
  ownership, widget data validation, 64 KB payload cap).
- Response schemas optional at first (fastify would strip unknown fields — enable only after
  auditing) — start with `body`/`params`/`querystring` only.
- Multipart upload route and socket handlers are out of scope (socket payloads keep service
  validation).

## 4. Sequencing

| Step | Scope | Risk | Verify |
|---|---|---|---|
| 1 | `pool.on("error")`, timeouts, slow-query log | tiny | unit + app tests |
| 2 | Kysely dep, `schema.ts`, adapter, transaction helper; no queries converted yet | small | typecheck, all tests |
| 3 | Migrator + `0001_init.sql` + baseline stamping; remove `SCHEMA_SQL` | medium | `migrations.test.ts`, boot test on fresh + legacy schema, seed |
| 4 | Convert simple DB modules to Kysely (Phase A) | low | existing integration tests |
| 5 | Convert boards/elements/widgets simple queries; keep CTEs as `sql` | medium | hot-path test, `EXPLAIN` spot-check |
| 6 | TypeBox schemas for auth/boards/account/uploads routes + error mapping | medium | app tests for 400s, client build |

Each step is a separate branch/PR and ships independently; tests run against a real Postgres via
`createTestSchema` as today.

## 5. Non-goals

- No ORM entities/repositories, no change to the server-authoritative / rev model.
- No move of business logic into SQL beyond what already is there.
- No change to the Docker runtime (still `node --import tsx server/index.ts`, `kysely` is a plain
  dependency).

## 6. Sessions and cookies — review (appendix)

### How it works today

- **Token**: 32 random bytes (`randomBytes(32).toString("base64url")`) handed to the browser in
  the `sid` cookie. Only `sha256(token)` is stored in `sessions.token_hash` (PK) with
  `user_id`, `created_at`, `expires_at`, `user_agent`; a DB leak does not yield usable tokens.
- **Cookie attributes**: `HttpOnly`, `SameSite=Lax`, `Secure` (default when `NODE_ENV=production`,
  `COOKIE_SECURE=false` override for plain HTTP), `Path=/`, `Max-Age` = `SESSION_TTL_DAYS` (30).
  `clearCookie` repeats the same attributes so deletion matches in every browser.
- **Lifetime**: absolute `expires_at` = now + TTL. Sliding renewal: `resolveSession` extends the
  DB row when < 15 days remain, but does **not** re-issue the cookie, so the browser cookie
  still expires at the original `Max-Age` and the user is logged out at that point even though
  the DB row was extended. Renewal is effectively one-shot per login.
- **Revocation**: logout deletes the row and clears the cookie (idempotent); a password change
  deletes all other session rows and keeps the caller's; account deletion deletes all rows.
  There is no admin "sessions" list UI, and no per-device revoke beyond changing the password.
- **Sweeper**: expired rows are deleted on read and by a 6-hour `unref`'d interval.
- **CSRF**: no tokens. `SameSite=Lax` blocks cross-site POSTs from forms/fetches; on top,
  `csrfGuard` rejects any non-GET/HEAD/OPTIONS request whose `Origin` header is present and is
  not `http(s)://<Host>`, and rejects bodies that are neither `application/json` nor
  `multipart/form-data`.
- **Login/session fixation**: a fresh random token is created on every login/verification/OAuth
  callback; no session id is reused before authentication.
- **Password**: `scrypt` with `N=16384, r=8, p=1`, 16-byte random salt, 64-byte key, stored as
  `scrypt$N$r$p$salt$hash`; comparison via `timingSafeEqual`; malformed hashes fail closed.
- **Email/OAuth**: 6-digit codes stored as `sha256(userId:code)`, 15-min TTL, 5 attempts, 60 s
  resend cooldown; OAuth state/verifier/nonce live in an `httpOnly` `oauth_state` cookie scoped
  to `/api/auth/google` for 10 min, `safeNextPath` rejects `//` and `\` redirects, ID tokens are
  verified against Google JWKS (`iss`/`aud`/`nonce`/`exp`).

### Assessment against common practice

Mostly solid for a self-hosted classroom app: opaque high-entropy server-side sessions with
hashed-at-rest tokens, `HttpOnly`/`Secure`/`SameSite=Lax` cookie, Origin check plus JSON-only
bodies as CSRF defence, fresh session on login, scrypt password hashing, no secrets in reads,
`timingSafeEqual` where it matters. That matches the OWASP Session Management Cheat Sheet in
its core recommendations.

### Gaps / follow-ups (small unless noted)

1. **Sliding cookie drift** — extend the DB row *and* re-send `Set-Cookie` with a fresh
   `Max-Age` on renewal, otherwise "30-day" sessions end at the first cookie expiry while the DB
   thinks they were extended. (Requires `resolveSession` to signal renewal to the reply layer;
   ~20 lines.)
2. **Cookie name/scope hardening** — `__Host-sid` prefix (HTTPS-only deploys) guarantees
   host-only + `Path=/` + `Secure`; currently `sid` is fine but the prefix is free defence.
3. **`Cache-Control: no-store`** on authenticated JSON responses (`/api/*` except immutable
   uploads/avatars) so proxies/browsers do not cache them; not set today.
4. **Security headers** — there is no CSP / `X-Frame-Options` / `Referrer-Policy` set by the
   app or nginx; add at ingress (`frame-ancestors 'none'`, HSTS) and a basic CSP for the SPA.
5. **Rate limiter is in-process and keys on `request.ip`**. The server deliberately has no
   `trustProxy`, and nginx forwards `Host` but not `X-Forwarded-For`, so `request.ip` is the
   nginx pod address — with one ingress that is effectively a *global* per-email+IP budget
   (10 failures / 15 min across all users) and no real per-IP limit. Decide: either set
   `trustProxy` to the cluster CIDR (AGENTS §9 currently forbids trusting proxy headers) and
   forward `X-Forwarded-For`, or key the limiter on email only (current effective behaviour) and
   accept the global budget, or move rate limiting to the ingress (Traefik) for IP-level limits.
6. **scrypt cost** — `N=2^14` is the common floor; consider `N=2^15` with re-hash on successful
   login (`verifyPassword` can report a needed upgrade).
7. **Session hygiene extras** — list/revoke individual sessions (the `user_agent` column is
   already stored), a short "last seen" touch, and logout-everywhere (password change covers it
   but there is no explicit button).
8. **`Secure` in plain-HTTP dev/deployments** — `COOKIE_SECURE=false` is a documented
   escape hatch; make sure production values keep it true (Helm already sets `cookieSecure:
   true`).

## 7. Planned fix: sliding renewal must re-send the cookie

Status: agreed follow-up, not implemented yet (user asked to document first).

### Problem

`resolveSession` (server/auth/session.ts) extends `sessions.expires_at` by `sessionTtlMs` when
less than `SESSION_RENEW_THRESHOLD_MS` (15 days) remain, but never sends a new `Set-Cookie`.
The browser cookie keeps its original `Max-Age` (= `SESSION_TTL_DAYS`), so at day 30 the browser
drops the cookie while the DB row was pushed to day 60 — the user is logged out at the original
expiry and the extension is wasted. "Sliding 30-day sessions" therefore do not actually slide.

### Target behaviour

- When a session is renewed on any authenticated request, the response carries a fresh
  `Set-Cookie: sid=…; Max-Age=<SESSION_TTL_DAYS>; HttpOnly; SameSite=Lax; Secure; Path=/`
  with the same token.
- The cookie value does not change (no rotation; rotation would invalidate parallel tabs that
  still hold the old token in flight). Row and cookie therefore expire together.
- Renewal stays rare: the threshold is 15 days, so at most one re-send per session per ~15 days
  (not on every request) — no extra `Set-Cookie` chatter.

### Implementation sketch

1. `resolveSession(token)` returns `{ user, renewed: boolean }` (or a small `ResolvedSession`
   union) instead of `UserPublic | null`; `userFromRequestCookie` keeps its current signature for
   sockets (`renewed` ignored there, since Socket.IO has no HTTP reply to attach a cookie to —
   the DB extension still applies and the user simply re-authenticates on cookie expiry if they
   never make an HTTP request in the last half of the TTL).
2. `requireUser(request, reply)` — Fastify handlers already get `(request, reply)`; only call
   sites that need the cookie to slide must pass `reply`. Where the route signature is
   `async (request) =>` and the auth check is inline (`boards`, `members`, `invites`,
   `account`, `widgets`, `uploads`), change to `(request, reply)`. Routes that never need the
   renewal (e.g. `GET /boards` still benefits) — simplest: thread `reply` through everywhere
   `requireUser` is called; `currentUser(request)` gets an optional `onRenew` callback so
   `avatarAssetRoutes` / `uploadAssetRoutes` (streaming replies that set their own headers) can
   opt in or out.
3. `setSessionCookie` already takes care of attributes; renew uses the token from the request
   (`sessionToken(request)`), not a new random token, so `createSession` is not involved.
   `reply.setCookie` can be called before the handler sends its payload; for zip/stream
   replies it must be called before headers are flushed.
4. Tests (`server/app.test.ts` or a new `server/auth/session.test.ts`): create a session with an
   `expires_at` inside the renewal window (direct DB update), call `GET /api/auth/me` or
   `GET /api/boards` with the cookie, assert the response has `Set-Cookie` carrying the same
   token and a refreshed `Max-Age`, and that a session far from expiry (or freshly renewed)
   does not re-send it.

### Out of scope for this fix

Cookie rotation per request, `__Host-` prefix, `Cache-Control`/security headers, rate-limiter
keying — listed in §6 as separate follow-ups.

## 8. Production-readiness assessment (beyond a self-hosted classroom tool)

"Solid for a self-hosted classroom app" is not the same as "ready to sell as a product". The
authentication/session core is mostly there (opaque server-side sessions, hashed tokens,
HttpOnly/Secure/SameSite cookie, Origin+JSON CSRF guard, scrypt passwords, hashed email codes
with TTL/attempt limits, PKCE OAuth with nonce/JWKS checks). Gaps that a product/compliance
review will raise, grouped by area:

### Account & session security
- Sliding cookie re-send (§7) — currently broken UX promise; must ship.
- No "active sessions" list / per-device revoke; `user_agent` is stored but never shown.
- No email notification on security events (password change, email change, new sign-in).
- No 2FA, no login history, no breached-password check, no session list UI, no explicit
  "log out everywhere".
- Password policy is length ≥ 8 only; no strength meter / common-password block.
- Email verification prevents sign-in only before first verify; email change is code-confirmed
  (good) but the old address gets no "your email was changed" heads-up.
- Account deletion is hard delete of owned boards and blobs; no export/portability (GDPR data
  export), no grace period/undelete, no audit trail.

### Abuse, limits & operations
- Auth rate limiter is in-process and keyed on `request.ip`, which behind nginx is the proxy
  address — no real per-IP/IPv6-prefix throttling; resets on restart and does not span replicas
  (server is pinned to 1 replica today). For a product: ingress-level IP limits + Redis/DB-backed
  counters if replicas grow.
- No global request rate limiting / quota per user; uploads are capped by size but not per user.
- No structured audit log for admin actions (board delete, member changes, account deletion).
- Single replica by design (in-process Socket.IO rooms + presence + rate limiter); horizontal
  scaling needs the Redis adapter + sticky sessions (see `docs/scaling-realtime.md`).
- No graceful DB pool error handler / statement timeouts yet (steps 1–2 of this plan).
- No health/readiness distinction beyond `/api/health` `{ok:true}` (does not check DB/S3).

### Privacy & compliance
- No Terms/Privacy links in the UI, no cookie/telemetry consent, no DPA/GDPR data export or
  retention policy, no data-processing register.
- Uploads are private and membership-gated (good), but there is no virus scan of uploaded
  media; MIME allowlist is a reasonable first line.
- Soft-deleted boards and uploads are retained indefinitely (soft delete was a conscious
  choice; a product needs a purge/retention job and a documented window).

### Browser & transport hardening
- CSP / HSTS / `frame-ancestors` / `Referrer-Policy` are not set by app or nginx.
- `Cache-Control: no-store` missing on authenticated JSON responses.
- `__Host-` cookie prefix and `Secure`-only enforcement depend on deploy config.
- Secrets: SMTP/S3/Google secrets come from env (Helm `extraEnvFrom`); no secret rotation
  story, no key-versioning for anything encrypted (nothing is encrypted at rest by the app).
- Dependency/supply-chain: no automated audit/renovate in repo (CI is release-only).

### Product-level features that a buyer expects
- Organisations/teams/workspaces, SSO (SAML/OIDC), roles beyond teacher/student, per-board
  quotas, billing, admin console, backups/restore UI, usage analytics.
- i18n/localisation, accessibility (a11y) audit, browser/device support matrix.
- Email sender reputation (SPF/DKIM/DMARC) and bounce handling are deploy concerns, not in code.

Bottom line: the codebase is a well-structured single-tenant-ish team tool with a sound auth
core, but "product in production" implies the hardening, abuse-control, compliance and
operations list above; none of those are architectural rewrites — they are additive work that
can be sequenced after the DB tooling plan and the sliding-cookie fix.
