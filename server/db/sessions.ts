import { db, type Db } from "./index";

export interface SessionRecord {
  userId: string;
  expiresAt: number;
}

export async function insertSession(
  input: { tokenHash: string; userId: string; createdAt: number; expiresAt: number; userAgent: string | null },
  conn: Db = db,
): Promise<void> {
  await conn
    .insertInto("sessions")
    .values({
      token_hash: input.tokenHash,
      user_id: input.userId,
      created_at: input.createdAt,
      expires_at: input.expiresAt,
      user_agent: input.userAgent,
    })
    .execute();
}

export async function findSession(tokenHash: string, conn: Db = db): Promise<SessionRecord | null> {
  const row = await conn
    .selectFrom("sessions")
    .select(["user_id", "expires_at"])
    .where("token_hash", "=", tokenHash)
    .executeTakeFirst();
  return row ? { userId: row.user_id, expiresAt: Number(row.expires_at) } : null;
}

export async function extendSession(tokenHash: string, expiresAt: number, conn: Db = db): Promise<void> {
  await conn
    .updateTable("sessions")
    .set({ expires_at: expiresAt })
    .where("token_hash", "=", tokenHash)
    .execute();
}

export async function deleteSession(tokenHash: string, conn: Db = db): Promise<void> {
  await conn.deleteFrom("sessions").where("token_hash", "=", tokenHash).execute();
}

/** Signs the user out everywhere except the session that performed the change. */
export async function deleteOtherSessions(
  userId: string,
  keepTokenHash: string,
  conn: Db = db,
): Promise<number> {
  const result = await conn
    .deleteFrom("sessions")
    .where("user_id", "=", userId)
    .where("token_hash", "<>", keepTokenHash)
    .executeTakeFirst();
  return Number(result.numDeletedRows ?? 0);
}

export async function deleteUserSessions(userId: string, conn: Db = db): Promise<void> {
  await conn.deleteFrom("sessions").where("user_id", "=", userId).execute();
}

/** Reclaims rows that resolveSession would already refuse; returns the number of rows dropped. */
export async function deleteExpiredSessions(now = Date.now(), conn: Db = db): Promise<number> {
  const result = await conn.deleteFrom("sessions").where("expires_at", "<", now).executeTakeFirst();
  return Number(result.numDeletedRows ?? 0);
}
