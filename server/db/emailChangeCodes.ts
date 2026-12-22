import { db, type Db } from "./index";

export interface EmailChangeRecord {
  newEmail: string;
  codeHash: string;
  expiresAt: number;
  attempts: number;
  sentAt: number;
}

export async function findEmailChange(userId: string, conn: Db = db): Promise<EmailChangeRecord | null> {
  const row = await conn
    .selectFrom("email_change_codes")
    .select(["new_email", "code_hash", "expires_at", "attempts", "sent_at"])
    .where("user_id", "=", userId)
    .executeTakeFirst();
  return row
    ? {
        newEmail: row.new_email,
        codeHash: row.code_hash,
        expiresAt: Number(row.expires_at),
        attempts: Number(row.attempts),
        sentAt: Number(row.sent_at),
      }
    : null;
}

export async function upsertEmailChange(
  input: { userId: string; newEmail: string; codeHash: string; expiresAt: number; sentAt: number },
  conn: Db = db,
): Promise<void> {
  await conn
    .insertInto("email_change_codes")
    .values({
      user_id: input.userId,
      new_email: input.newEmail,
      code_hash: input.codeHash,
      expires_at: input.expiresAt,
      attempts: 0,
      sent_at: input.sentAt,
    })
    .onConflict((oc) =>
      oc.column("user_id").doUpdateSet({
        new_email: (eb) => eb.ref("excluded.new_email"),
        code_hash: (eb) => eb.ref("excluded.code_hash"),
        expires_at: (eb) => eb.ref("excluded.expires_at"),
        attempts: 0,
        sent_at: (eb) => eb.ref("excluded.sent_at"),
      }),
    )
    .execute();
}

export async function incrementEmailChangeAttempts(userId: string, conn: Db = db): Promise<number> {
  const row = await conn
    .updateTable("email_change_codes")
    .set({ attempts: (eb) => eb("attempts", "+", 1) })
    .where("user_id", "=", userId)
    .returning("attempts")
    .executeTakeFirst();
  return Number(row?.attempts ?? 0);
}

export async function deleteEmailChange(userId: string, conn: Db = db): Promise<void> {
  await conn.deleteFrom("email_change_codes").where("user_id", "=", userId).execute();
}
