# Scaling the realtime hot path

Status: Stage 0 (broadcast/query hot path) and Stage 2 (multi-replica over Redis) are implemented;
Stage 1 (load test) and Stage 3 (in-memory board state) remain design-only until measurements justify
them. Stage 2 lives in `server/realtime/io.ts` (Redis adapter + cross-node role/revocation events),
`server/realtime/presence.ts` (`RedisPresenceRegistry`, one hash per board per node with a heartbeat
TTL), `server/lib/redis.ts` (clients), `server/lib/rateLimit.ts` (Redis sliding window with an
in-memory fallback) and `deploy/helm/brdysch` (2 replicas, `RollingUpdate`, websocket-only client).

## Where we are

Server processes keep no durable state: PostgreSQL is the source of truth (`elements` rows with
`version` per element (LWW) and `rev` per board, monotonic, drives resync), uploads live in object
storage, and Socket.IO rooms/broadcasts, presence and the auth rate limiter are shared through Redis
(Valkey) when `REDIS_URL` is set. Without `REDIS_URL` the server still runs as one process with the
in-memory adapter and rate limiter. The chart defaults to 2 replicas with a `RollingUpdate` strategy;
keep it at 1 when `server.redis.url` is empty.

Stage 0 (done, `perf/hot-path-broadcasts-and-queries`):

- **Broadcast fan-out is per role, not per socket.** Each joined socket sits in `board:<id>` and
  in `board:<id>:role:<teacher|student>`. `broadcastElement` emits the redacted payload once per
  role room (2 emits) instead of walking the socket list and redacting once per recipient.
  `notifyElementsCreated` does the same. Redaction is a pure function of `(element, role)`, so this
  is behaviour-preserving.
- **Mutation hot path is two round trips.** Before: `getMemberRole` + `findBoard` + `findElement` +
  `BEGIN; UPDATE boards … RETURNING rev; UPDATE/INSERT element; COMMIT` (≈6 statements, 4 round
  trips) per `element.update`, and the socket handler ran an extra `getMemberRole` in `gate` before
  calling the service. Now `findBoardElementAccess` returns board, role and element in one query,
  and `insertElementsWithRev` / `updateElementWithRev` / `deleteElementWithRev` bump `rev` and write
  the element in one CTE statement. Role is still read from `board_members` on every mutation
  (AGENTS invariant 4); a removed member is refused on the next write.
- Batch create checks live count and id collisions in one query (`checkElementCreate`); a unique
  violation from a concurrent batch maps to `conflict` instead of 500.

What is still O(N) or serialised, and where the ceiling is:

1. **`boards.rev` row** is the single serialisation point for a board: every mutation takes a row
   lock on the board row for the duration of the statement. Comfortable to a few hundred
   mutations/sec per board, then ack latency grows.
2. **Per-connection emit cost** is now O(1) emits but each emit is still serialised JSON per socket
   by Socket.IO; 40 sockets × 20 updates/s is fine, 400 × 20 is not.
3. **Join snapshot**: a late joiner reads up to 2000 elements (`MAX_ELEMENTS_PER_BOARD`, `data` up to
   128 KB) from Postgres and JSON-parses them on every join/reconnect storm.
4. **Presence is in-process**; two replicas cannot see each other's cursors or rooms, and
   `notifyRoleChanged` / `notifyAccessRevoked` only reach sockets on the local process.

## Stage 1 — load test (prerequisite for everything else)

Goal: measure 1–4 above on a normal machine before adding infrastructure. Do not optimise blind.

Suggested harness: `scripts/loadtest.ts` (dev-only, not part of the app).

- Drive `attachHandlers` from `server/realtime/boardSocket.ts` with N fake `SocketLike`s (the same
  shape `boardSocket.test.ts` uses), wired to the real services and a real Postgres. This exercises
  the full path — gating, SQL, redaction, broadcast — without TCP, so it runs in the sandbox too.
  Add a second mode that uses a real `socket.io-client` fleet (k6 or a node script) for transport
  costs when running on a normal machine.
- Seed: one board, 1 teacher + 39 students, 500–2000 elements of mixed kinds (mostly stickies),
  one running quiz with responses.
- Scenarios:
  - **Class idle**: 40 sockets joined, cursors at 10 Hz each.
  - **Drag storm**: 5 concurrent draggers sending `element.update` every `DRAG_PATCH_MS` (50 ms)
    for 60 s. Expected: 100 mutations/s.
  - **Join storm**: 40 joins against a 2000-element board, then 40 periodic reconnects.
  - **Widget burst**: 30 students submit a quiz answer within 1 s.
- Metrics to record (histogram per scenario): `element.update` ack p50/p95/p99, mutations/s
  sustained, DB statements/s and pool wait time, `pg_stat_activity` active count, process RSS,
  event-loop lag, bytes emitted per mutation.
- Exit criteria for staying on the current architecture: ack p95 < 50 ms and p99 < 150 ms under the
  drag storm and join storm on the reference machine (define the reference machine: 2 vCPU, the
  chart's 1 CPU limit as the floor).
- Triggers to move on:
  - ack p95 > 100 ms or `boards` row contention visible in `pg_stat_activity` → Stage 3 (in-memory
    board state / write coalescing), because the bottleneck is the board-row lock.
  - join storm dominates → snapshot cache / delta-only joins.
  - need `replicas > 1` for rolling deploys, HA or more than ~200 concurrent sockets → Stage 2.

## Stage 2 — Redis adapter for Socket.IO (multi-replica)

Only when one replica is no longer enough (HA, zero-downtime deploys, or measured broadcast/connection
limits). Goal: N stateless server pods behind the existing Traefik ingress.

Dependencies to add: `@socket.io/redis-adapter` (pub/sub) or `@socket.io/redis-streams-adapter`
(when pub/sub message loss on disconnect matters), `ioredis`, and a Redis/KeyDB/Valkey service in
`murtll/brdysch-infra` (single instance + persistence is fine at this size; it is a broadcast bus,
not a source of truth).

Design:

- **Rooms and fans-out.** With the adapter, `io.to(room).emit(...)` and `socket.to(room).emit(...)`
  are broadcast across nodes automatically. The role rooms from Stage 0 (`board:<id>:role:<r>`) keep
  working unchanged and stay O(1) emits per node plus one Redis publish per role per mutation — the
  adapter only needs to forward events for rooms that exist on other nodes.
- **Transport and sessions.** Socket.IO long-polling requires sticky sessions; either set
  `transports: ["websocket"]` on the client (acceptable: the app is online-only, D7) or enable
  cookie-based affinity on the ingress. WebSocket-only is the simpler path and needs no ingress
  change.
- **Presence moves to Redis.** `PresenceRegistry` (in-memory Map) is per-node. Replace it with a
  Redis hash per board (`presence:<boardId>`: `connectionId → JSON`) plus a short TTL refreshed by
  the client's cursor/selection events; `list(boardId)` becomes one `HGETALL`. On disconnect/leave
  the node deletes its entries. Cursors stay fire-and-forget (`cursor.move` is not persisted today
  and should not become a Redis write per move: throttle to `CURSOR_THROTTLE_MS` and keep
  per-connection state in the node, publishing only to peers via the adapter room).
- **Role changes and revocation are cross-node.** `notifyRoleChanged` / `notifyAccessRevoked`
  currently iterate `io.in(room).fetchSockets()`, which does work across the adapter but is an
  awaited, O(nodes) round trip. Publish an internal event (`board:role_changed`,
  `board:access_revoked`) and let each node update/evict its local sockets; keep the
  `socket.data.role` cache valid only for redaction, never for authorisation — `board_members` is
  still read on every mutation (invariant 4), and `board.join` re-reads it too.
- **Rate limiter.** `server/lib/rateLimit.ts` is in-process; behind N replicas the effective limit is
  N×. Move its counters to Redis (`INCR` + `EXPIRE`) or key by client IP at the ingress. Note
  AGENTS invariant 9: no `trustProxy`, so IP-based limits must use `request.socket.remoteAddress`
  (Traefik's forwarded headers are not trusted today — if per-client limiting behind the proxy is
  needed, that decision has to be revisited explicitly).
- **Readiness/liveness.** Pods no longer hold unique state, so rolling deploys need no drain dance;
  on shutdown, `io.close()` and let clients reconnect to another pod (they rejoin with `sinceRev`
  and get a delta from `listElementsSince`, so no snapshot storm).
- **Config.** `REDIS_URL` (empty = in-memory single-replica mode, matching today's behaviour).
  Tests must keep running with no Redis: adapter wiring is behind the env var; `boardSocket.test.ts`
  stays transport-agnostic.

Out of scope for Stage 2: PostgreSQL stays the source of truth; nobody caches element state in
Redis.

## Stage 3 — optional in-memory board state (single writer per board)

Only if Stage 1 shows the `boards` row lock or SQL round trips are the ceiling (hundreds of
mutations/s on one board, e.g. 50+ simultaneous draggers). This is what Miro/Figma-style systems do:
the live board lives in memory on one owner node, Postgres is the durable log/snapshot.

- Owner node = `hash(boardId) % N`; other nodes forward mutations (via Redis) to the owner; a
  mutation is applied to the in-memory board, written through to Postgres (one statement, no read),
  then broadcast. Reads (snapshot/delta) serve from the in-memory copy.
- Coalesce intermediate drag patches (`x/y/w/h` only) for ~500 ms or until pointer-up before
  writing, while still broadcasting every step. Creation, deletion, widget control and data patches
  stay synchronous write-through.
- Evict boards with no connected sockets (LRU); reload from `listLiveElements` on demand.
- This is the largest complexity step (invalidation, ownership hand-off on node failure, crash
  window for coalesced patches). Do not start it without a failing metric from Stage 1.

## Rollout order

1. Merge Stage 0 (this branch): no operational change, measurable query/emit reduction.
2. Add `scripts/loadtest.ts` + record a baseline in the PR description.
3. If replicas are needed: add Redis (infra repo), adapter + presence + internal events + rate
   limiter, drop `replicas: 1`, set `transport: websocket` in the client.
4. Re-run the same load test against 2 replicas and compare ack latency and DB metrics.
5. Stage 3 only if the load test still points at the board row.
