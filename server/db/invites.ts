import type { Invite, InviteRole } from "../../shared/types";
import { pool, query, queryOne, type Queryable } from "./index";

export interface InviteRow {
  id: string;
  board_id: string;
  token_hash: string;
  email: string | null;
  role: InviteRole;
  created_by: string;
  created_at: string | number;
  expires_at: string | number | null;
  max_uses: number;
  uses: number;
  revoked: boolean | number;
}

export function rowToInvite(row: InviteRow): Invite {
  return {
    id: row.id,
    boardId: row.board_id,
    role: row.role,
    email: row.email,
    expiresAt: row.expires_at === null ? null : Number(row.expires_at),
    maxUses: Number(row.max_uses),
    uses: Number(row.uses),
    revoked: row.revoked === true || Number(row.revoked) === 1,
    createdBy: row.created_by,
    createdAt: Number(row.created_at),
  };
}

export async function insertInvite(invite: Invite, tokenHash: string, db: Queryable = pool): Promise<void> {
  await db.query(
    `INSERT INTO invites (id, board_id, token_hash, email, role, created_by, created_at, expires_at, max_uses, uses, revoked)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
    [
      invite.id,
      invite.boardId,
      tokenHash,
      invite.email,
      invite.role,
      invite.createdBy,
      invite.createdAt,
      invite.expiresAt,
      invite.maxUses,
      invite.uses,
      invite.revoked,
    ],
  );
}

export async function findInviteById(id: string, db: Queryable = pool): Promise<Invite | null> {
  const row = await queryOne<InviteRow>("SELECT * FROM invites WHERE id = $1", [id], db);
  return row ? rowToInvite(row) : null;
}

export async function findInviteByTokenHash(tokenHash: string, db: Queryable = pool): Promise<Invite | null> {
  const row = await queryOne<InviteRow>("SELECT * FROM invites WHERE token_hash = $1", [tokenHash], db);
  return row ? rowToInvite(row) : null;
}

export async function listInvites(boardId: string, db: Queryable = pool): Promise<Invite[]> {
  const rows = await query<InviteRow>(
    "SELECT * FROM invites WHERE board_id = $1 ORDER BY created_at DESC",
    [boardId],
    db,
  );
  return rows.map(rowToInvite);
}

export async function revokeInviteRow(id: string, db: Queryable = pool): Promise<void> {
  await db.query("UPDATE invites SET revoked = TRUE WHERE id = $1", [id]);
}

/** Consumes one use; the row is revoked once it reaches `max_uses`. */
export async function consumeInviteUse(id: string, db: Queryable = pool): Promise<void> {
  await db.query(
    `UPDATE invites SET uses = uses + 1,
            revoked = CASE WHEN uses + 1 >= max_uses THEN TRUE ELSE revoked END
      WHERE id = $1`,
    [id],
  );
}
