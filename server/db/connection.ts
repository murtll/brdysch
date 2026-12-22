// PostgreSQL connection: pg pool wrapped by Kysely. Kept separate from index.ts so the migrator and
// the query layer can both import it without a cycle.
//
// The pool is created lazily on first use and rebuilt when DATABASE_URL changes: tests rewrite
// DATABASE_URL per file (createTestSchema) before their dynamic import, and in a reused worker the
// module may already have been evaluated for another file.

import { Pool } from "pg";
import { CompiledQuery, Kysely, PostgresDialect } from "kysely";
import { config } from "../lib/config";
import type { Database } from "./schema";

/** Root connection, a transaction, or any Kysely handle over the same database. */
export type Db = Kysely<Database>;
export type Trx = Db;

let activeUrl: string | null = null;
let activePool: Pool | null = null;
let activeDb: Db | null = null;

function currentUrl(): string {
  return process.env["DATABASE_URL"]?.trim() || config.databaseUrl;
}

function createPool(url: string): Pool {
  const created = new Pool({
    connectionString: url,
    max: config.database.poolMax,
    application_name: "brdysch",
    ...(config.database.statementTimeoutMs > 0 ? { statement_timeout: config.database.statementTimeoutMs } : {}),
    ...(config.database.idleInTransactionTimeoutMs > 0
      ? { idle_in_transaction_session_timeout: config.database.idleInTransactionTimeoutMs }
      : {}),
  });
  // A dead idle connection must never crash the process (unhandled 'error' on a Pool).
  created.on("error", (error) => {
    if (config.nodeEnv !== "test") console.error("[db] idle client error", error);
  });
  return created;
}

function logQuery(event: { level: string; queryDurationMillis: number; query: { sql: string }; error?: unknown }): void {
  if (config.nodeEnv === "test") return;
  if (event.level === "error") {
    console.error("[db] query failed", event.error);
    return;
  }
  if (event.queryDurationMillis >= config.database.slowQueryMs) {
    console.warn(`[db] slow query ${Math.round(event.queryDurationMillis)}ms: ${event.query.sql.slice(0, 200)}`);
  }
}

function ensure(): { pool: Pool; db: Db } {
  const url = currentUrl();
  if (activeDb === null || activePool === null || activeUrl !== url) {
    const previous = activePool;
    activePool = createPool(url);
    activeUrl = url;
    activeDb = new Kysely<Database>({
      dialect: new PostgresDialect({ pool: activePool }),
      log: logQuery,
    });
    // The old pool's clients belong to a schema this process no longer uses; release them best-effort.
    void previous?.end().catch(() => undefined);
  }
  return { pool: activePool, db: activeDb };
}

/** Current root connection; rebuilt when DATABASE_URL changes. */
export const db: Db = new Proxy({} as Db, {
  get(_target, property) {
    const real = ensure().db;
    const value = Reflect.get(real as object, property, real);
    return typeof value === "function" ? (value as (...args: unknown[]) => unknown).bind(real) : value;
  },
});

/** The pg pool behind `db`. */
export function getPool(): Pool {
  return ensure().pool;
}

/** Runs a parameterised raw query on the root handle or a transaction. */
export async function query<R = Record<string, unknown>>(
  text: string,
  values: unknown[] = [],
  conn: Db = db,
): Promise<R[]> {
  const result = await conn.executeQuery(CompiledQuery.raw(text, values));
  return result.rows as unknown as R[];
}

export async function queryOne<R = Record<string, unknown>>(
  text: string,
  values: unknown[] = [],
  conn: Db = db,
): Promise<R | null> {
  const rows = await query<R>(text, values, conn);
  return rows[0] ?? null;
}

/** Runs `fn` inside BEGIN/COMMIT and rolls back on any thrown error. */
export async function withTransaction<T>(fn: (trx: Db) => Promise<T>): Promise<T> {
  return db.transaction().execute(fn);
}

/** Closes the pool (tests and graceful shutdown). */
export async function closeDb(): Promise<void> {
  const pool = activePool;
  activePool = null;
  activeDb = null;
  activeUrl = null;
  if (pool) await pool.end();
}
