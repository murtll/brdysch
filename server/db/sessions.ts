import { pool, queryOne, type Queryable } from "./index";

export interface SessionRecord {
  userId: string;
  expiresAt: number;
}

export async function insertSession(
  input: { tokenHash: string; userId: string; createdAt: number; expiresAt: number; userAgent: string | null },
  db: Queryable = pool,
): Promise<void> {
  await db.query(
    "INSERT INTO sessions (token_hash, user_id, created_at, expires_at, user_agent) VALUES ($1, $2, $3, $4, $5)",
    [input.tokenHash, input.userId, input.createdAt, input.expiresAt, input.userAgent],
  );
}

export async function findSession(tokenHash: string, db: Queryable = pool): Promise<SessionRecord | null> {
  const row = await queryOne<{ user_id: string; expires_at: string | number }>(
    "SELECT user_id, expires_at FROM sessions WHERE token_hash = $1",
    [tokenHash],
    db,
  );
  return row ? { userId: row.user_id, expiresAt: Number(row.expires_at) } : null;
}

export async function extendSession(tokenHash: string, expiresAt: number, db: Queryable = pool): Promise<void> {
  await db.query("UPDATE sessions SET expires_at = $1 WHERE token_hash = $2", [expiresAt, tokenHash]);
}

export async function deleteSession(tokenHash: string, db: Queryable = pool): Promise<void> {
  await db.query("DELETE FROM sessions WHERE token_hash = $1", [tokenHash]);
}

/** Signs the user out everywhere except the session that performed the change. */
export async function deleteOtherSessions(
  userId: string,
  keepTokenHash: string,
  db: Queryable = pool,
): Promise<number> {
  const result = await db.query("DELETE FROM sessions WHERE user_id = $1 AND token_hash <> $2", [
    userId,
    keepTokenHash,
  ]);
  return Number(result.rowCount ?? 0);
}

export async function deleteUserSessions(userId: string, db: Queryable = pool): Promise<void> {
  await db.query("DELETE FROM sessions WHERE user_id = $1", [userId]);
}

/** Reclaims rows that resolveSession would already refuse; returns the number of rows dropped. */
export async function deleteExpiredSessions(now = Date.now(), db: Queryable = pool): Promise<number> {
  const result = await db.query("DELETE FROM sessions WHERE expires_at < $1", [now]);
  return Number(result.rowCount ?? 0);
}
