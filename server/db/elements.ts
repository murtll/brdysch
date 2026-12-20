import type { Element } from "../../shared/types";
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
