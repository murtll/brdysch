// PostgreSQL access layer entry point: pool/Kysely handle come from connection.ts, row mappers and
// migration helpers live here. Raw atomic CTE statements go through `query`/`queryOne` or Kysely's
// CompiledQuery; typed builders cover simple CRUD so their SQL shape and round trips stay explicit.

import type { Element, ElementKind, Id } from "../../shared/types";
import { isWidgetKind, normalizeWidgetData } from "../../shared/widgets";
import { db, type Db } from "./connection";

export { closeDb, db, getPool, query, queryOne, withTransaction } from "./connection";
export type { Db } from "./connection";
export type { Database } from "./schema";
export type { Trx } from "./connection";
export { newId } from "../lib/ids";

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
  group_id?: string | null;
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
    ...(typeof row.group_id === "string" && row.group_id.length > 0 ? { groupId: row.group_id } : {}),
    createdAt: Number(row.created_at),
    updatedAt: Number(row.updated_at),
  } as Element;
}

/** One transaction: bump the board rev and return it. That rev is stamped on every element written by the mutation. */
export async function bumpRev(boardId: Id, conn: Db = db): Promise<number> {
  const row = await conn
    .updateTable("boards")
    .set({ rev: (eb) => eb("rev", "+", 1), updated_at: Date.now() })
    .where("id", "=", boardId)
    .where("deleted_at", "is", null)
    .returning("rev")
    .executeTakeFirst();
  return Number(row?.rev ?? 0);
}

/** Rev-delta resync (D6): tombstones included so clients can drop deleted ids. */
export async function listElementsSince(boardId: Id, sinceRev: number, conn: Db = db): Promise<Element[]> {
  const rows = await conn
    .selectFrom("elements")
    .selectAll()
    .where("board_id", "=", boardId)
    .where("rev", ">", sinceRev)
    .orderBy("rev", "asc")
    .orderBy("id", "asc")
    .execute();
  return rows.map((row) => rowToElement(row as unknown as ElementRow));
}

export { applyMigrations, migrateToLatest } from "./migrator";
