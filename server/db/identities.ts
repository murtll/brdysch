import { pool, queryOne, type Queryable } from "./index";

export const GOOGLE_PROVIDER = "google";

export interface IdentityRecord {
  provider: string;
  subject: string;
  userId: string;
}

/** External provider link (provider + subject) to the local account it signs in as. */
export async function findIdentity(
  provider: string,
  subject: string,
  db: Queryable = pool,
): Promise<IdentityRecord | null> {
  const row = await queryOne<{ provider: string; subject: string; user_id: string }>(
    "SELECT provider, subject, user_id FROM user_identities WHERE provider = $1 AND subject = $2",
    [provider, subject],
    db,
  );
  return row ? { provider: row.provider, subject: row.subject, userId: row.user_id } : null;
}

export async function linkIdentity(
  input: { provider: string; subject: string; userId: string; email: string | null; createdAt: number },
  db: Queryable = pool,
): Promise<void> {
  await db.query(
    `INSERT INTO user_identities (provider, subject, user_id, email, created_at)
     VALUES ($1, $2, $3, $4, $5)
     ON CONFLICT (provider, subject) DO UPDATE SET user_id = EXCLUDED.user_id, email = EXCLUDED.email`,
    [input.provider, input.subject, input.userId, input.email, input.createdAt],
  );
}
