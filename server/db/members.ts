import type { InviteRole, Role } from "../../shared/types";
import { sql } from "kysely";
import { db, type Db } from "./index";

export async function getMemberRole(boardId: string, userId: string, conn: Db = db): Promise<Role | null> {
  const row = await conn
    .selectFrom("board_members as m")
    .innerJoin("boards as b", (join) => join.onRef("b.id", "=", "m.board_id").on("b.deleted_at", "is", null))
    .select("m.role")
    .where("m.board_id", "=", boardId)
    .where("m.user_id", "=", userId)
    .executeTakeFirst();
  return row ? row.role : null;
}

export async function insertMember(
  boardId: string,
  userId: string,
  role: Role,
  createdAt: number,
  conn: Db = db,
): Promise<void> {
  await conn
    .insertInto("board_members")
    .values({ board_id: boardId, user_id: userId, role, created_at: createdAt })
    .onConflict((oc) =>
      oc.columns(["board_id", "user_id"]).doUpdateSet({
        role: (eb) => eb.ref("excluded.role"),
        created_at: (eb) => eb.ref("excluded.created_at"),
      }),
    )
    .execute();
}

export async function updateMemberRoleRow(
  boardId: string,
  userId: string,
  role: InviteRole,
  conn: Db = db,
): Promise<void> {
  await conn
    .updateTable("board_members")
    .set({ role })
    .where("board_id", "=", boardId)
    .where("user_id", "=", userId)
    .execute();
}

export async function deleteMemberRow(boardId: string, userId: string, conn: Db = db): Promise<void> {
  await conn
    .deleteFrom("board_members")
    .where("board_id", "=", boardId)
    .where("user_id", "=", userId)
    .execute();
}

export interface MemberRow {
  boardId: string;
  userId: string;
  role: Role;
  createdAt: number;
}

export async function findMembershipRow(
  boardId: string,
  userId: string,
  conn: Db = db,
): Promise<MemberRow | null> {
  const row = await conn
    .selectFrom("board_members")
    .select(["board_id", "user_id", "role", "created_at"])
    .where("board_id", "=", boardId)
    .where("user_id", "=", userId)
    .executeTakeFirst();
  if (!row) return null;
  return {
    boardId: row.board_id,
    userId: row.user_id,
    role: row.role,
    createdAt: Number(row.created_at),
  };
}

export async function listMemberRows(boardId: string, conn: Db = db): Promise<MemberRow[]> {
  const rows = await conn
    .selectFrom("board_members")
    .select(["board_id", "user_id", "role", "created_at"])
    .where("board_id", "=", boardId)
    .orderBy(sql`CASE WHEN role = 'teacher' THEN 0 ELSE 1 END`)
    .orderBy("created_at", "asc")
    .execute();
  return rows.map((row) => ({
    boardId: row.board_id,
    userId: row.user_id,
    role: row.role,
    createdAt: Number(row.created_at),
  }));
}

export async function countStudents(boardId: string, conn: Db = db): Promise<number> {
  const row = await conn
    .selectFrom("board_members")
    .select((eb) => eb.fn.countAll<string>().as("total"))
    .where("board_id", "=", boardId)
    .where("role", "=", "student")
    .executeTakeFirst();
  return Number(row?.total ?? 0);
}

export async function listStudentIds(boardId: string, conn: Db = db): Promise<string[]> {
  const rows = await conn
    .selectFrom("board_members")
    .select("user_id")
    .where("board_id", "=", boardId)
    .where("role", "=", "student")
    .execute();
  return rows.map((row) => row.user_id);
}

export async function sharesBoard(viewerId: string, targetId: string, conn: Db = db): Promise<boolean> {
  const row = await conn
    .selectFrom("board_members as a")
    .innerJoin("board_members as b", "b.board_id", "a.board_id")
    .innerJoin("boards as board", (join) => join.onRef("board.id", "=", "a.board_id").on("board.deleted_at", "is", null))
    .select((eb) => eb.lit(1).as("found"))
    .where("a.user_id", "=", viewerId)
    .where("b.user_id", "=", targetId)
    .limit(1)
    .executeTakeFirst();
  return row !== undefined;
}
