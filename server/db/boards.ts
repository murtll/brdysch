import { sql } from "kysely";
import { normalizeBoardBackground } from "../../shared/background";
import type { Board, BoardBackground, BoardSummary, Role } from "../../shared/types";
import { db, type Db } from "./index";

export interface BoardRow {
  id: string;
  title: string;
  owner_id: string;
  rev: number;
  background?: BoardBackground | string | null;
  created_at: string | number;
  updated_at: string | number;
}

function storedBackground(value: BoardRow["background"]): BoardBackground | undefined {
  if (value === null || value === undefined) return undefined;
  let parsed: unknown = value;
  if (typeof value === "string") {
    try {
      parsed = JSON.parse(value) as unknown;
    } catch {
      return undefined;
    }
  }
  const normalized = normalizeBoardBackground(parsed);
  return normalized.pattern === "none" && normalized.color === undefined ? undefined : normalized;
}

export function rowToBoard(row: BoardRow): Board {
  const background = storedBackground(row.background);
  return {
    id: row.id,
    title: row.title,
    ownerId: row.owner_id,
    rev: Number(row.rev),
    ...(background === undefined ? {} : { background }),
    createdAt: Number(row.created_at),
    updatedAt: Number(row.updated_at),
  };
}

export async function findBoard(id: string, conn: Db = db): Promise<Board | null> {
  const row = await conn
    .selectFrom("boards")
    .selectAll()
    .where("id", "=", id)
    .where("deleted_at", "is", null)
    .executeTakeFirst();
  return row ? rowToBoard(row as BoardRow) : null;
}

/** Board and the caller's role on it in one query; role is null for non-members, null result when the board is gone. */
export async function findBoardAccess(
  boardId: string,
  userId: string,
  conn: Db = db,
): Promise<{ board: Board; role: Role | null } | null> {
  const row = await conn
    .selectFrom("boards as b")
    .leftJoin("board_members as m", (join) => join.onRef("m.board_id", "=", "b.id").on("m.user_id", "=", userId))
    .select([
      "b.id",
      "b.title",
      "b.owner_id",
      "b.rev",
      "b.background",
      "b.created_at",
      "b.updated_at",
      "m.role as member_role",
    ])
    .where("b.id", "=", boardId)
    .where("b.deleted_at", "is", null)
    .executeTakeFirst();
  if (!row) return null;
  return { board: rowToBoard(row as unknown as BoardRow), role: row.member_role ?? null };
}

export async function insertBoard(
  input: { id: string; title: string; ownerId: string; createdAt: number; background?: BoardBackground },
  conn: Db = db,
): Promise<Board> {
  await conn
    .insertInto("boards")
    .values({
      id: input.id,
      title: input.title,
      owner_id: input.ownerId,
      rev: 0,
      background: input.background ?? null,
      created_at: input.createdAt,
      updated_at: input.createdAt,
    })
    .execute();
  return {
    id: input.id,
    title: input.title,
    ownerId: input.ownerId,
    rev: 0,
    ...(input.background === undefined ? {} : { background: input.background }),
    createdAt: input.createdAt,
    updatedAt: input.createdAt,
  };
}

/** Stores the canvas background; the board rev is bumped by the caller's mutation path. */
export async function updateBoardBackground(
  id: string,
  background: BoardBackground | null,
  rev: number,
  now: number,
  conn: Db = db,
): Promise<Board | null> {
  await conn
    .updateTable("boards")
    .set({ background: background === null ? null : (background as unknown as BoardBackground), rev, updated_at: now })
    .where("id", "=", id)
    .execute();
  return findBoard(id, conn);
}

export async function renameBoardRecord(id: string, title: string, now: number, conn: Db = db): Promise<Board | null> {
  await conn.updateTable("boards").set({ title, updated_at: now }).where("id", "=", id).execute();
  return findBoard(id, conn);
}

/** Soft delete: the row and its blobs stay; every board read filters deleted_at, so it vanishes from the app. */
export async function softDeleteBoardRecord(id: string, now: number, conn: Db = db): Promise<boolean> {
  const result = await conn
    .updateTable("boards")
    .set({ deleted_at: now })
    .where("id", "=", id)
    .where("deleted_at", "is", null)
    .executeTakeFirst();
  return Number(result.numUpdatedRows ?? 0) > 0;
}

/** Titles of the user's active (non-deleted) boards they own or belong to, for copy numbering. */
export async function listActiveBoardTitles(userId: string, conn: Db = db): Promise<string[]> {
  const rows = await conn
    .selectFrom("boards as b")
    .innerJoin("board_members as m", (join) => join.onRef("m.board_id", "=", "b.id").on("m.user_id", "=", userId))
    .select("b.title")
    .where("b.deleted_at", "is", null)
    .execute();
  return rows.map((row) => row.title);
}

export interface RawBoardSummary extends Omit<BoardSummary, "ownerName"> {
  ownerId: string;
}

export async function listBoardSummaries(userId: string, conn: Db = db): Promise<RawBoardSummary[]> {
  const rows = await conn
    .selectFrom("boards as b")
    .innerJoin("board_members as m", (join) => join.onRef("m.board_id", "=", "b.id").on("m.user_id", "=", userId))
    .select([
      "b.id",
      "b.title",
      "b.owner_id",
      "m.role as role",
      "b.updated_at as updated_at",
      sql<string>`(SELECT COUNT(*) FROM board_members bm WHERE bm.board_id = b.id)`.as("member_count"),
    ])
    .where("b.deleted_at", "is", null)
    .orderBy("b.updated_at", "desc")
    .orderBy("b.id", "asc")
    .execute();
  return rows.map((row) => ({
    id: row.id,
    title: row.title,
    ownerId: row.owner_id,
    role: row.role,
    memberCount: Number(row.member_count),
    updatedAt: Number(row.updated_at),
  }));
}

export async function listBoardsForUser(
  userId: string,
  conn: Db = db,
): Promise<Array<{ boardId: string; role: Role; title: string }>> {
  const rows = await conn
    .selectFrom("boards as b")
    .innerJoin("board_members as m", (join) => join.onRef("m.board_id", "=", "b.id").on("m.user_id", "=", userId))
    .select(["b.id as board_id", "m.role as role", "b.title as title"])
    .where("b.deleted_at", "is", null)
    .execute();
  return rows.map((r) => ({ boardId: r.board_id, role: r.role, title: r.title }));
}
