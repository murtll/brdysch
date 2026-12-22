import type { Board, Element, Role } from "../../shared/types";
import type { BoardRow } from "./boards";
import { pool, query, queryOne, rowToElement, type ElementRow, type Queryable } from "./index";

function serializeElementData(data: Record<string, unknown>): string {
  return JSON.stringify(data);
}

export async function findElement(id: string, db: Queryable = pool): Promise<Element | null> {
  const row = await queryOne<ElementRow>("SELECT * FROM elements WHERE id = $1", [id], db);
  return row ? rowToElement(row) : null;
}

export async function insertElementRow(element: Element, db: Queryable = pool): Promise<void> {
  await db.query(
    `INSERT INTO elements (id, board_id, kind, x, y, w, h, z, data, created_by, version, rev, deleted, created_at, updated_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::jsonb, $10, $11, $12, $13, $14, $15)`,
    [
      element.id,
      element.boardId,
      element.kind,
      element.x,
      element.y,
      element.w,
      element.h,
      element.z,
      serializeElementData(element.data as Record<string, unknown>),
      element.createdBy,
      element.version,
      element.rev,
      element.deleted,
      element.createdAt,
      element.updatedAt,
    ],
  );
}

export async function saveElementRow(element: Element, db: Queryable = pool): Promise<void> {
  await db.query(
    `UPDATE elements SET x = $1, y = $2, w = $3, h = $4, z = $5, data = $6::jsonb, version = $7, rev = $8,
            deleted = $9, updated_at = $10
      WHERE id = $11`,
    [
      element.x,
      element.y,
      element.w,
      element.h,
      element.z,
      serializeElementData(element.data as Record<string, unknown>),
      element.version,
      element.rev,
      element.deleted,
      element.updatedAt,
      element.id,
    ],
  );
}

export async function listLiveElements(boardId: string, db: Queryable = pool): Promise<Element[]> {
  const rows = await query<ElementRow>(
    "SELECT * FROM elements WHERE board_id = $1 AND deleted = FALSE ORDER BY z ASC, id ASC",
    [boardId],
    db,
  );
  return rows.map(rowToElement);
}

export async function countLiveElements(boardId: string, db: Queryable = pool): Promise<number> {
  const row = await queryOne<{ total: string | number }>(
    "SELECT COUNT(*) AS total FROM elements WHERE board_id = $1 AND deleted = FALSE",
    [boardId],
    db,
  );
  return Number(row?.total ?? 0);
}

/** Board, the caller's role on it and an optional element of that board in one query. */
export async function findBoardElementAccess(
  input: { boardId: string; elementId: string; userId: string },
  db: Queryable = pool,
): Promise<{ board: Board; role: Role | null; element: Element | null } | null> {
  const row = await queryOne<
    BoardRow &
      { member_role: Role | null } & { [K in keyof ElementRow as `e_${K}`]: ElementRow[K] | null }
  >(
    `SELECT b.id, b.title, b.owner_id, b.rev, b.created_at, b.updated_at, m.role AS member_role,
            e.id AS e_id, e.board_id AS e_board_id, e.kind AS e_kind, e.x AS e_x, e.y AS e_y, e.w AS e_w,
            e.h AS e_h, e.z AS e_z, e.data AS e_data, e.created_by AS e_created_by, e.version AS e_version,
            e.rev AS e_rev, e.deleted AS e_deleted, e.created_at AS e_created_at, e.updated_at AS e_updated_at
       FROM boards b
       LEFT JOIN board_members m ON m.board_id = b.id AND m.user_id = $3
       LEFT JOIN elements e ON e.id = $2 AND e.board_id = b.id
      WHERE b.id = $1 AND b.deleted_at IS NULL`,
    [input.boardId, input.elementId, input.userId],
    db,
  );
  if (!row) return null;
  const element =
    row.e_id === null
      ? null
      : rowToElement({
          id: row.e_id,
          board_id: row.e_board_id as string,
          kind: row.e_kind as string,
          x: row.e_x as number,
          y: row.e_y as number,
          w: row.e_w as number,
          h: row.e_h as number,
          z: row.e_z as number,
          data: row.e_data as Record<string, unknown> | string,
          created_by: row.e_created_by as string,
          version: row.e_version as number,
          rev: row.e_rev as number,
          deleted: row.e_deleted as boolean | number,
          created_at: row.e_created_at as string | number,
          updated_at: row.e_updated_at as string | number,
        });
  return {
    board: {
      id: row.id,
      title: row.title,
      ownerId: row.owner_id,
      rev: Number(row.rev),
      createdAt: Number(row.created_at),
      updatedAt: Number(row.updated_at),
    },
    role: row.member_role,
    element,
  };
}

/** Live count plus which requested ids already exist (any board): one query for batch-create pre-checks. */
export async function checkElementCreate(
  boardId: string,
  ids: readonly string[],
  db: Queryable = pool,
): Promise<{ live: number; taken: string[] }> {
  const row = await queryOne<{ live: string | number; taken: string[] }>(
    `SELECT (SELECT COUNT(*) FROM elements WHERE board_id = $1 AND deleted = FALSE) AS live,
            COALESCE((SELECT array_agg(id) FROM elements WHERE id = ANY($2::text[])), '{}'::text[]) AS taken`,
    [boardId, ids],
    db,
  );
  return { live: Number(row?.live ?? 0), taken: row?.taken ?? [] };
}

/** Inserts a validated batch and bumps the board rev in one statement; null when the board is gone. */
export async function insertElementsWithRev(
  input: { boardId: string; userId: string; elements: Element[]; now: number },
  db: Queryable = pool,
): Promise<number | null> {
  const payload = input.elements.map((element) => ({
    id: element.id,
    kind: element.kind,
    x: element.x,
    y: element.y,
    w: element.w,
    h: element.h,
    z: element.z,
    data: element.data,
  }));
  const row = await queryOne<{ rev: number; inserted: string | number }>(
    `WITH bumped AS (
       UPDATE boards SET rev = rev + 1, updated_at = $3 WHERE id = $1 AND deleted_at IS NULL RETURNING rev
     ), inserted AS (
       INSERT INTO elements (id, board_id, kind, x, y, w, h, z, data, created_by, version, rev, deleted, created_at, updated_at)
       SELECT t.id, $1, t.kind, t.x, t.y, t.w, t.h, t.z, t.data, $2, 1, bumped.rev, FALSE, $3, $3
         FROM bumped,
              jsonb_to_recordset($4::jsonb) AS t(id text, kind text, x double precision, y double precision,
                                                  w double precision, h double precision, z integer, data jsonb)
       RETURNING 1
     )
     SELECT bumped.rev, (SELECT COUNT(*) FROM inserted) AS inserted FROM bumped`,
    [input.boardId, input.userId, input.now, JSON.stringify(payload)],
    db,
  );
  if (!row) return null;
  if (Number(row.inserted) !== input.elements.length) throw new Error("element batch insert count mismatch");
  return Number(row.rev);
}

/**
 * Writes an element update and bumps the board rev atomically; null when the live target is gone
 * or another writer already moved it past `expectedVersion` (compare-and-swap; callers retry).
 */
export async function updateElementWithRev(
  element: Element,
  expectedVersion: number,
  db: Queryable = pool,
): Promise<number | null> {
  const row = await queryOne<{ rev: number }>(
    `WITH bumped AS (
       UPDATE boards SET rev = rev + 1, updated_at = $3
        WHERE id = $2
          AND deleted_at IS NULL
          AND EXISTS (
            SELECT 1 FROM elements WHERE id = $1 AND board_id = $2 AND deleted = FALSE AND version = $12
          )
       RETURNING rev
     ), updated AS (
       UPDATE elements
          SET x = $4, y = $5, w = $6, h = $7, z = $8, data = $9::jsonb, version = $10, rev = bumped.rev,
              deleted = $11, updated_at = $3
         FROM bumped
        WHERE elements.id = $1 AND elements.board_id = $2 AND elements.version = $12
       RETURNING elements.id
     )
     SELECT bumped.rev AS rev FROM bumped JOIN updated ON TRUE`,
    [
      element.id,
      element.boardId,
      element.updatedAt,
      element.x,
      element.y,
      element.w,
      element.h,
      element.z,
      serializeElementData(element.data as Record<string, unknown>),
      element.version,
      element.deleted,
      expectedVersion,
    ],
    db,
  );
  return row ? Number(row.rev) : null;
}

/** Tombstones a live element and bumps the board rev atomically; null when the live target is gone. */
export async function deleteElementWithRev(
  input: { id: string; boardId: string; now: number },
  db: Queryable = pool,
): Promise<number | null> {
  const row = await queryOne<{ rev: number }>(
    `WITH target AS (
       SELECT 1 FROM elements WHERE id = $1 AND board_id = $2 AND deleted = FALSE
     ), bumped AS (
       UPDATE boards SET rev = rev + 1, updated_at = $3
        WHERE id = $2 AND deleted_at IS NULL AND EXISTS (SELECT 1 FROM target)
       RETURNING rev
     )
     UPDATE elements
        SET deleted = TRUE, version = version + 1, rev = bumped.rev, updated_at = $3
       FROM bumped
      WHERE elements.id = $1 AND elements.board_id = $2
     RETURNING bumped.rev`,
    [input.id, input.boardId, input.now],
    db,
  );
  return row ? Number(row.rev) : null;
}
