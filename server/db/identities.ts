import { db, type Db } from "./index";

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
  conn: Db = db,
): Promise<IdentityRecord | null> {
  const row = await conn
    .selectFrom("user_identities")
    .select(["provider", "subject", "user_id"])
    .where("provider", "=", provider)
    .where("subject", "=", subject)
    .executeTakeFirst();
  return row ? { provider: row.provider, subject: row.subject, userId: row.user_id } : null;
}

export async function linkIdentity(
  input: { provider: string; subject: string; userId: string; email: string | null; createdAt: number },
  conn: Db = db,
): Promise<void> {
  await conn
    .insertInto("user_identities")
    .values({
      provider: input.provider,
      subject: input.subject,
      user_id: input.userId,
      email: input.email,
      created_at: input.createdAt,
    })
    .onConflict((oc) =>
      oc.columns(["provider", "subject"]).doUpdateSet({
        user_id: (eb) => eb.ref("excluded.user_id"),
        email: (eb) => eb.ref("excluded.email"),
      }),
    )
    .execute();
}
