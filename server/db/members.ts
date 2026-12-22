import type { InviteRole, MemberSummary, Membership, Role } from "../../shared/types";
import { avatarUrlFor } from "./users";
import { sql } from "kysely";
import { db, type Db } from "./index";

export async function getMemberRole(boardId: string, userId: string, conn: Db = db): Promise<Role | null> {
  // Soft-deleted boards grant no role: every authorization check goes through here.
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

export async function findMembership(boardId: string, userId: string, conn: Db = db): Promise<Membership | null> {
  const row = await conn
    .selectFrom("board_members as m")
    .innerJoin("users as u", "u.id", "m.user_id")
    .select([
      "m.board_id",
      "m.user_id",
      "m.role",
      "m.created_at",
      "u.id as u_id",
      "u.email as u_email",
      "u.name as u_name",
      "u.avatar_key as u_avatar_key",
      "u.avatar_updated_at as u_avatar_updated_at",
      "u.sidebar_position as u_sidebar_position",
      "u.theme as u_theme",
      "u.created_at as u_created_at",
    ])
    .where("m.board_id", "=", boardId)
    .where("m.user_id", "=", userId)
    .executeTakeFirst();
  if (!row) return null;
  return {
    boardId: row.board_id,
    userId: row.user_id,
    role: row.role,
    createdAt: Number(row.created_at),
    user: {
      id: row.u_id,
      email: row.u_email,
      name: row.u_name,
      avatarUrl: avatarUrlFor({
        id: row.u_id,
        avatar_key: row.u_avatar_key,
        avatar_updated_at: row.u_avatar_updated_at,
      }),
      sidebarPosition: row.u_sidebar_position,
      theme: row.u_theme,
      createdAt: Number(row.u_created_at),
    },
  };
}

export async function listMembers(boardId: string, conn: Db = db): Promise<MemberSummary[]> {
  const rows = await conn
    .selectFrom("board_members as m")
    .innerJoin("users as u", "u.id", "m.user_id")
    .select([
      "m.user_id",
      "m.role",
      "u.name",
      "u.email",
      "u.avatar_key",
      "u.avatar_updated_at",
    ])
    .where("m.board_id", "=", boardId)
    .orderBy(sql`CASE WHEN m.role = 'teacher' THEN 0 ELSE 1 END`)
    .orderBy("m.created_at", "asc")
    .orderBy("u.name", "asc")
    .execute();
  return rows.map((row) => ({
    userId: row.user_id,
    role: row.role,
    name: row.name,
    email: row.email,
    avatarUrl: avatarUrlFor({
      id: row.user_id,
      avatar_key: row.avatar_key,
      avatar_updated_at: row.avatar_updated_at,
    }),
  }));
}

/** `expected` in widget aggregates (§16): students on the board. */
export async function countStudents(boardId: string, conn: Db = db): Promise<number> {
  const row = await conn
    .selectFrom("board_members")
    .select((eb) => eb.fn.countAll<string>().as("total"))
    .where("board_id", "=", boardId)
    .where("role", "=", "student")
    .executeTakeFirst();
  return Number(row?.total ?? 0);
}

/** Student user ids on a board; teacher practice responses are kept out of the class aggregate. */
export async function listStudentIds(boardId: string, conn: Db = db): Promise<string[]> {
  const rows = await conn
    .selectFrom("board_members")
    .select("user_id")
    .where("board_id", "=", boardId)
    .where("role", "=", "student")
    .execute();
  return rows.map((row) => row.user_id);
}

/** True when the two users share at least one board (used to gate avatar visibility). */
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

