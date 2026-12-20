import { pool, queryOne, type Queryable } from "./index";

export interface VerificationCodeRecord {
  codeHash: string;
  expiresAt: number;
  attempts: number;
  sentAt: number;
}

interface VerificationCodeRow {
  code_hash: string;
  expires_at: string | number;
  attempts: string | number;
  sent_at: string | number;
}

function rowToRecord(row: VerificationCodeRow): VerificationCodeRecord {
  return {
    codeHash: row.code_hash,
    expiresAt: Number(row.expires_at),
    attempts: Number(row.attempts),
    sentAt: Number(row.sent_at),
  };
}

export async function findVerificationCode(userId: string, db: Queryable = pool): Promise<VerificationCodeRecord | null> {
  const row = await queryOne<VerificationCodeRow>(
    "SELECT code_hash, expires_at, attempts, sent_at FROM email_verification_codes WHERE user_id = $1",
    [userId],
    db,
  );
  return row ? rowToRecord(row) : null;
}

export async function upsertVerificationCode(
  input: { userId: string; codeHash: string; expiresAt: number; sentAt: number },
  db: Queryable = pool,
): Promise<void> {
  await db.query(
    `INSERT INTO email_verification_codes (user_id, code_hash, expires_at, attempts, sent_at)
     VALUES ($1, $2, $3, 0, $4)
     ON CONFLICT (user_id) DO UPDATE SET code_hash = EXCLUDED.code_hash, expires_at = EXCLUDED.expires_at,
       attempts = 0, sent_at = EXCLUDED.sent_at`,
    [input.userId, input.codeHash, input.expiresAt, input.sentAt],
  );
}

export async function incrementVerificationAttempts(userId: string, db: Queryable = pool): Promise<number> {
  const row = await queryOne<{ attempts: string | number }>(
    "UPDATE email_verification_codes SET attempts = attempts + 1 WHERE user_id = $1 RETURNING attempts",
    [userId],
    db,
  );
  return Number(row?.attempts ?? 0);
}

export async function deleteVerificationCode(userId: string, db: Queryable = pool): Promise<void> {
  await db.query("DELETE FROM email_verification_codes WHERE user_id = $1", [userId]);
}
