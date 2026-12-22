// PostgreSQL access layer: a single pool plus small typed helpers. Statements use $1..$n placeholders.
// `Db` is anything that can run a query (the pool or a transaction client), so callers can pass a
// client to keep several statements atomic.

import type { PoolClient, QueryResultRow } from "pg";
import { Pool } from "pg";
import type { Element, ElementKind, Id } from "../../shared/types";
import { isWidgetKind, normalizeWidgetData } from "../../shared/widgets";
import { config } from "../lib/config";
import { SCHEMA_SQL } from "./migrations";

export { newId } from "../lib/ids";

export interface Queryable {
  query<R extends QueryResultRow = QueryResultRow>(text: string, values?: unknown[]): Promise<{ rows: R[]; rowCount: number | null }>;
}

export const pool = new Pool({ connectionString: config.databaseUrl });

/** Runs a parameterised query on the pool (or a supplied transaction client). */
export async function query<R extends QueryResultRow = QueryResultRow>(
  text: string,
  values: unknown[] = [],
  db: Queryable = pool,
): Promise<R[]> {
  const result = await db.query<R>(text, values);
  return result.rows;
}

export async function queryOne<R extends QueryResultRow = QueryResultRow>(
  text: string,
  values: unknown[] = [],
  db: Queryable = pool,
): Promise<R | null> {
  const rows = await query<R>(text, values, db);
  return rows[0] ?? null;
}

/** Runs `fn` inside BEGIN/COMMIT on a dedicated client, rolling back on any thrown error. */
export async function withTransaction<T>(fn: (client: Queryable) => Promise<T>): Promise<T> {
  const client: PoolClient = await pool.connect();
  try {
    await client.query("BEGIN");
    const result = await fn(client);
    await client.query("COMMIT");
    return result;
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

/** Creates the schema if missing; safe to call repeatedly. */
export async function applyMigrations(db: Queryable = pool): Promise<void> {
  await db.query(SCHEMA_SQL);
}

/** Closes the pool (tests and graceful shutdown). */
export async function closeDb(): Promise<void> {
  await pool.end();
}

export interface ElementRow {
  id: string;
  board_id: string;
  kind: string;
  x: number;
  y: number;
  w: number;
  h: number;
  z: number;
  data: Record<string, unknown> | string;
  created_by: string;
  version: number;
  rev: number;
  deleted: boolean | number;
  created_at: string | number;
  updated_at: string | number;
}

export function rowToElement(row: ElementRow): Element {
  const kind = row.kind as ElementKind;
  const raw = typeof row.data === "string" ? (JSON.parse(row.data) as Record<string, unknown>) : row.data;
  const data = isWidgetKind(kind) ? normalizeWidgetData(kind, raw as never) : raw;
  return {
    id: row.id,
    boardId: row.board_id,
    kind,
    x: Number(row.x),
    y: Number(row.y),
    w: Number(row.w),
    h: Number(row.h),
    z: Number(row.z),
    data,
    createdBy: row.created_by,
    version: Number(row.version),
    rev: Number(row.rev),
    deleted: row.deleted === true || Number(row.deleted) === 1,
    createdAt: Number(row.created_at),
    updatedAt: Number(row.updated_at),
  } as Element;
}

/** One transaction: bump the board rev and return it. That rev is stamped on every element written by the mutation. */
export async function bumpRev(boardId: Id, db: Queryable = pool): Promise<number> {
  const row = await queryOne<{ rev: number }>(
    "UPDATE boards SET rev = rev + 1, updated_at = $1 WHERE id = $2 AND deleted_at IS NULL RETURNING rev",
    [Date.now(), boardId],
    db,
  );
  return Number(row?.rev ?? 0);
}

/** Rev-delta resync (D6): tombstones included so clients can drop deleted ids. */
export async function listElementsSince(boardId: Id, sinceRev: number, db: Queryable = pool): Promise<Element[]> {
  const rows = await query<ElementRow>(
    "SELECT * FROM elements WHERE board_id = $1 AND rev > $2 ORDER BY rev ASC, id ASC",
    [boardId, sinceRev],
    db,
  );
  return rows.map(rowToElement);
}
