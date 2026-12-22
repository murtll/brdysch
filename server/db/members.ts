import type { InviteRole, MemberSummary, Membership, Role } from "../../shared/types";
import { pool, query, queryOne, type Queryable } from "./index";
import { avatarUrlFor } from "./users";

export async function getMemberRole(boardId: string, userId: string, db: Queryable = pool): Promise<Role | null> {
  // Soft-deleted boards grant no role: every authorization check goes through here.
  const row = await queryOne<{ role: Role }>(
    `SELECT m.role FROM board_members m JOIN boards b ON b.id = m.board_id AND b.deleted_at IS NULL
      WHERE m.board_id = $1 AND m.user_id = $2`,
    [boardId, userId],
    db,
  );
  return row ? row.role : null;
}

export async function insertMember(
  boardId: string,
  userId: string,
  role: Role,
  createdAt: number,
  db: Queryable = pool,
): Promise<void> {
  await db.query(
    `INSERT INTO board_members (board_id, user_id, role, created_at) VALUES ($1, $2, $3, $4)
     ON CONFLICT (board_id, user_id) DO UPDATE SET role = EXCLUDED.role, created_at = EXCLUDED.created_at`,
    [boardId, userId, role, createdAt],
  );
}

export async function updateMemberRoleRow(
  boardId: string,
  userId: string,
  role: InviteRole,
  db: Queryable = pool,
): Promise<void> {
  await db.query("UPDATE board_members SET role = $1 WHERE board_id = $2 AND user_id = $3", [role, boardId, userId]);
}

export async function deleteMemberRow(boardId: string, userId: string, db: Queryable = pool): Promise<void> {
  await db.query("DELETE FROM board_members WHERE board_id = $1 AND user_id = $2", [boardId, userId]);
}

export async function findMembership(boardId: string, userId: string, db: Queryable = pool): Promise<Membership | null> {
  const row = await queryOne<{
    board_id: string;
    user_id: string;
    role: Role;
    created_at: string | number;
    u_id: string;
    u_email: string;
    u_name: string;
    u_avatar_key: string | null;
    u_avatar_updated_at: string | number | null;
    u_created_at: string | number;
  }>(
    `SELECT m.board_id, m.user_id, m.role, m.created_at, u.id AS u_id, u.email AS u_email, u.name AS u_name,
            u.avatar_key AS u_avatar_key, u.avatar_updated_at AS u_avatar_updated_at,
            u.created_at AS u_created_at
       FROM board_members m JOIN users u ON u.id = m.user_id
      WHERE m.board_id = $1 AND m.user_id = $2`,
    [boardId, userId],
    db,
  );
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
      createdAt: Number(row.u_created_at),
    },
  };
}

export async function listMembers(boardId: string, db: Queryable = pool): Promise<MemberSummary[]> {
  const rows = await query<{
    user_id: string;
    role: Role;
    name: string;
    email: string;
    avatar_key: string | null;
    avatar_updated_at: string | number | null;
  }>(
    `SELECT m.user_id, m.role, u.name, u.email, u.avatar_key, u.avatar_updated_at
       FROM board_members m JOIN users u ON u.id = m.user_id
      WHERE m.board_id = $1
      ORDER BY CASE m.role WHEN 'teacher' THEN 0 ELSE 1 END, m.created_at ASC, u.name ASC`,
    [boardId],
    db,
  );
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
export async function countStudents(boardId: string, db: Queryable = pool): Promise<number> {
  const row = await queryOne<{ total: string | number }>(
    "SELECT COUNT(*) AS total FROM board_members WHERE board_id = $1 AND role = 'student'",
    [boardId],
    db,
  );
  return Number(row?.total ?? 0);
}

/** Student user ids on a board; teacher practice responses are kept out of the class aggregate. */
export async function listStudentIds(boardId: string, db: Queryable = pool): Promise<string[]> {
  const rows = await query<{ user_id: string }>(
    "SELECT user_id FROM board_members WHERE board_id = $1 AND role = 'student'",
    [boardId],
    db,
  );
  return rows.map((row) => row.user_id);
}

/** True when the two users share at least one board (used to gate avatar visibility). */
export async function sharesBoard(viewerId: string, targetId: string, db: Queryable = pool): Promise<boolean> {
  const row = await queryOne<{ found: number }>(
    `SELECT 1 AS found
       FROM board_members a
       JOIN board_members b ON b.board_id = a.board_id
       JOIN boards board ON board.id = a.board_id AND board.deleted_at IS NULL
      WHERE a.user_id = $1 AND b.user_id = $2
      LIMIT 1`,
    [viewerId, targetId],
    db,
  );
  return row !== null;
}
