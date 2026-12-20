import { pool, queryOne, type Queryable } from "./index";

export interface EmailChangeRecord {
  newEmail: string;
  codeHash: string;
  expiresAt: number;
  attempts: number;
  sentAt: number;
}

interface EmailChangeRow {
  new_email: string;
  code_hash: string;
  expires_at: string | number;
  attempts: string | number;
  sent_at: string | number;
}

function rowToRecord(row: EmailChangeRow): EmailChangeRecord {
  return {
    newEmail: row.new_email,
    codeHash: row.code_hash,
    expiresAt: Number(row.expires_at),
    attempts: Number(row.attempts),
    sentAt: Number(row.sent_at),
  };
}

export async function findEmailChange(userId: string, db: Queryable = pool): Promise<EmailChangeRecord | null> {
  const row = await queryOne<EmailChangeRow>(
    "SELECT new_email, code_hash, expires_at, attempts, sent_at FROM email_change_codes WHERE user_id = $1",
    [userId],
    db,
  );
  return row ? rowToRecord(row) : null;
}

export async function upsertEmailChange(
  input: { userId: string; newEmail: string; codeHash: string; expiresAt: number; sentAt: number },
  db: Queryable = pool,
): Promise<void> {
  await db.query(
    `INSERT INTO email_change_codes (user_id, new_email, code_hash, expires_at, attempts, sent_at)
     VALUES ($1, $2, $3, $4, 0, $5)
     ON CONFLICT (user_id) DO UPDATE SET new_email = EXCLUDED.new_email, code_hash = EXCLUDED.code_hash,
       expires_at = EXCLUDED.expires_at, attempts = 0, sent_at = EXCLUDED.sent_at`,
    [input.userId, input.newEmail, input.codeHash, input.expiresAt, input.sentAt],
  );
}

export async function incrementEmailChangeAttempts(userId: string, db: Queryable = pool): Promise<number> {
  const row = await queryOne<{ attempts: string | number }>(
    "UPDATE email_change_codes SET attempts = attempts + 1 WHERE user_id = $1 RETURNING attempts",
    [userId],
    db,
  );
  return Number(row?.attempts ?? 0);
}

export async function deleteEmailChange(userId: string, db: Queryable = pool): Promise<void> {
  await db.query("DELETE FROM email_change_codes WHERE user_id = $1", [userId]);
}
