import type { Board, BoardSummary, Role } from "../../shared/types";
import { pool, query, queryOne, type Queryable } from "./index";

export interface BoardRow {
  id: string;
  title: string;
  owner_id: string;
  rev: number;
  created_at: string | number;
  updated_at: string | number;
}

export function rowToBoard(row: BoardRow): Board {
  return {
    id: row.id,
    title: row.title,
    ownerId: row.owner_id,
    rev: Number(row.rev),
    createdAt: Number(row.created_at),
    updatedAt: Number(row.updated_at),
  };
}

export async function findBoard(id: string, db: Queryable = pool): Promise<Board | null> {
  const row = await queryOne<BoardRow>("SELECT * FROM boards WHERE id = $1 AND deleted_at IS NULL", [id], db);
  return row ? rowToBoard(row) : null;
}

/** Board and the caller's role on it in one query; role is null for non-members, null result when the board is gone. */
export async function findBoardAccess(
  boardId: string,
  userId: string,
  db: Queryable = pool,
): Promise<{ board: Board; role: Role | null } | null> {
  const row = await queryOne<BoardRow & { member_role: Role | null }>(
    `SELECT b.id, b.title, b.owner_id, b.rev, b.created_at, b.updated_at, m.role AS member_role
       FROM boards b
       LEFT JOIN board_members m ON m.board_id = b.id AND m.user_id = $2
      WHERE b.id = $1 AND b.deleted_at IS NULL`,
    [boardId, userId],
    db,
  );
  if (!row) return null;
  return { board: rowToBoard(row), role: row.member_role };
}

export async function insertBoard(
  input: { id: string; title: string; ownerId: string; createdAt: number },
  db: Queryable = pool,
): Promise<Board> {
  await db.query("INSERT INTO boards (id, title, owner_id, rev, created_at, updated_at) VALUES ($1, $2, $3, 0, $4, $5)", [
    input.id,
    input.title,
    input.ownerId,
    input.createdAt,
    input.createdAt,
  ]);
  return {
    id: input.id,
    title: input.title,
    ownerId: input.ownerId,
    rev: 0,
    createdAt: input.createdAt,
    updatedAt: input.createdAt,
  };
}

export async function renameBoardRecord(id: string, title: string, now: number, db: Queryable = pool): Promise<Board | null> {
  await db.query("UPDATE boards SET title = $1, updated_at = $2 WHERE id = $3", [title, now, id]);
  return findBoard(id, db);
}

/** Soft delete: the row and its blobs stay; every board read filters deleted_at, so it vanishes from the app. */
export async function softDeleteBoardRecord(id: string, now: number, db: Queryable = pool): Promise<boolean> {
  const result = await db.query(
    "UPDATE boards SET deleted_at = $2 WHERE id = $1 AND deleted_at IS NULL",
    [id, now],
  );
  return (result.rowCount ?? 0) > 0;
}

/** Titles of the user's active (non-deleted) boards they own or belong to, for copy numbering. */
export async function listActiveBoardTitles(userId: string, db: Queryable = pool): Promise<string[]> {
  const rows = await query<{ title: string }>(
    `SELECT b.title FROM boards b
       JOIN board_members m ON m.board_id = b.id AND m.user_id = $1
      WHERE b.deleted_at IS NULL`,
    [userId],
    db,
  );
  return rows.map((row) => row.title);
}

export async function listBoardSummaries(userId: string, db: Queryable = pool): Promise<BoardSummary[]> {
  const rows = await query<{
    id: string;
    title: string;
    role: Role;
    owner_name: string;
    updated_at: string | number;
    member_count: string | number;
  }>(
    `SELECT b.id, b.title, m.role AS role, u.name AS owner_name, b.updated_at AS updated_at,
            (SELECT COUNT(*) FROM board_members bm WHERE bm.board_id = b.id) AS member_count
       FROM boards b
       JOIN board_members m ON m.board_id = b.id AND m.user_id = $1
       JOIN users u ON u.id = b.owner_id
      WHERE b.deleted_at IS NULL
      ORDER BY b.updated_at DESC, b.id ASC`,
    [userId],
    db,
  );
  return rows.map((row) => ({
    id: row.id,
    title: row.title,
    role: row.role,
    ownerName: row.owner_name,
    memberCount: Number(row.member_count),
    updatedAt: Number(row.updated_at),
  }));
}
