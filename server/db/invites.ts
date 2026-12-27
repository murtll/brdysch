import type { Invite, InviteRole } from "../../shared/types";
import { db, type Db } from "./index";

export interface InviteRow {
  id: string;
  board_id: string;
  token_hash: string;
  token?: string | null;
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
  const token = typeof row.token === "string" && row.token.length > 0 ? row.token : null;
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
    ...(token ? { url: `/invite/${token}` } : {}),
  };
}

export async function insertInvite(
  invite: Invite,
  tokenHash: string,
  conn: Db = db,
  token: string | null = null,
): Promise<void> {
  await conn
    .insertInto("invites")
    .values({
      id: invite.id,
      board_id: invite.boardId,
      token_hash: tokenHash,
      token,
      email: invite.email,
      role: invite.role,
      created_by: invite.createdBy,
      created_at: invite.createdAt,
      expires_at: invite.expiresAt,
      max_uses: invite.maxUses,
      uses: invite.uses,
      revoked: invite.revoked,
    })
    .execute();
}

export async function findInviteById(id: string, conn: Db = db): Promise<Invite | null> {
  const row = await conn.selectFrom("invites").selectAll().where("id", "=", id).executeTakeFirst();
  return row ? rowToInvite(row) : null;
}

export async function findInviteByTokenHash(tokenHash: string, conn: Db = db): Promise<Invite | null> {
  const row = await conn.selectFrom("invites").selectAll().where("token_hash", "=", tokenHash).executeTakeFirst();
  return row ? rowToInvite(row) : null;
}

export async function listInvites(boardId: string, conn: Db = db): Promise<Invite[]> {
  const rows = await conn
    .selectFrom("invites")
    .selectAll()
    .where("board_id", "=", boardId)
    .orderBy("created_at", "desc")
    .execute();
  return rows.map(rowToInvite);
}

export async function revokeInviteRow(id: string, conn: Db = db): Promise<void> {
  await conn.updateTable("invites").set({ revoked: true }).where("id", "=", id).execute();
}

/** Consumes one use; the row is revoked once it reaches `max_uses`. */
export async function consumeInviteUse(id: string, conn: Db = db): Promise<void> {
  await conn
    .updateTable("invites")
    .set({
      uses: (eb) => eb("uses", "+", 1),
      revoked: (eb) =>
        eb
          .case()
          .when(eb("uses", "+", 1), ">=", eb.ref("max_uses"))
          .then(true)
          .else(eb.ref("revoked"))
          .end(),
    })
    .where("id", "=", id)
    .execute();
}
