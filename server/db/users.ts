import type { UserPublic } from "../../shared/types";
import { pool, queryOne, type Queryable } from "./index";

export interface UserRow {
  id: string;
  email: string;
  name: string;
  password_hash: string;
  email_verified_at: string | number | null;
  avatar_key: string | null;
  avatar_updated_at: string | number | null;
  created_at: string | number;
}

export function avatarUrlFor(row: Pick<UserRow, "id" | "avatar_key" | "avatar_updated_at">): string | null {
  if (row.avatar_key === null) return null;
  // The version query parameter makes a replaced avatar bypass the browser cache.
  return `/avatars/${row.id}?v=${Number(row.avatar_updated_at ?? 0)}`;
}

export function rowToUserPublic(row: UserRow): UserPublic {
  return {
    id: row.id,
    email: row.email,
    name: row.name,
    avatarUrl: avatarUrlFor(row),
    createdAt: Number(row.created_at),
  };
}

export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

export async function findUserById(id: string, db: Queryable = pool): Promise<UserPublic | null> {
  const row = await queryOne<UserRow>("SELECT * FROM users WHERE id = $1", [id], db);
  return row ? rowToUserPublic(row) : null;
}

export async function findUserByEmail(email: string, db: Queryable = pool): Promise<UserPublic | null> {
  const row = await queryOne<UserRow>("SELECT * FROM users WHERE lower(email) = $1", [normalizeEmail(email)], db);
  return row ? rowToUserPublic(row) : null;
}

export async function findCredentialByEmail(
  email: string,
  db: Queryable = pool,
): Promise<{ user: UserPublic; passwordHash: string; emailVerifiedAt: number | null } | null> {
  const row = await queryOne<UserRow>("SELECT * FROM users WHERE lower(email) = $1", [normalizeEmail(email)], db);
  return row
    ? {
        user: rowToUserPublic(row),
        passwordHash: row.password_hash,
        emailVerifiedAt: row.email_verified_at === null ? null : Number(row.email_verified_at),
      }
    : null;
}

export async function findCredentialById(
  userId: string,
  db: Queryable = pool,
): Promise<{ user: UserPublic; passwordHash: string } | null> {
  const row = await queryOne<UserRow>("SELECT * FROM users WHERE id = $1", [userId], db);
  return row ? { user: rowToUserPublic(row), passwordHash: row.password_hash } : null;
}

export async function insertUser(
  input: {
    id: string;
    email: string;
    name: string;
    passwordHash: string;
    createdAt: number;
    emailVerified?: boolean;
  },
  db: Queryable = pool,
): Promise<UserPublic> {
  const email = normalizeEmail(input.email);
  await db.query(
    `INSERT INTO users (id, email, name, password_hash, email_verified_at, created_at)
     VALUES ($1, $2, $3, $4, $5, $6)`,
    [
      input.id,
      email,
      input.name,
      input.passwordHash,
      input.emailVerified === true ? input.createdAt : null,
      input.createdAt,
    ],
  );
  return { id: input.id, email, name: input.name, avatarUrl: null, createdAt: input.createdAt };
}

export async function deleteUser(userId: string, db: Queryable = pool): Promise<void> {
  await db.query("DELETE FROM users WHERE id = $1", [userId]);
}

export async function markEmailVerified(userId: string, verifiedAt: number, db: Queryable = pool): Promise<void> {
  await db.query("UPDATE users SET email_verified_at = $1 WHERE id = $2 AND email_verified_at IS NULL", [
    verifiedAt,
    userId,
  ]);
}

export async function updateUserName(userId: string, name: string, db: Queryable = pool): Promise<UserPublic | null> {
  await db.query("UPDATE users SET name = $1 WHERE id = $2", [name, userId]);
  return findUserById(userId, db);
}

export async function updateUserPasswordHash(
  userId: string,
  passwordHash: string,
  db: Queryable = pool,
): Promise<void> {
  await db.query("UPDATE users SET password_hash = $1 WHERE id = $2", [passwordHash, userId]);
}

/** Switches the login address; the code that proved ownership was sent to the new inbox. */
export async function updateUserEmail(
  userId: string,
  email: string,
  verifiedAt: number,
  db: Queryable = pool,
): Promise<UserPublic | null> {
  await db.query("UPDATE users SET email = $1, email_verified_at = $2 WHERE id = $3", [
    normalizeEmail(email),
    verifiedAt,
    userId,
  ]);
  return findUserById(userId, db);
}

export async function setUserAvatar(
  userId: string,
  key: string | null,
  updatedAt: number,
  db: Queryable = pool,
): Promise<UserPublic | null> {
  await db.query("UPDATE users SET avatar_key = $1, avatar_updated_at = $2 WHERE id = $3", [key, updatedAt, userId]);
  return findUserById(userId, db);
}

export async function findAvatarKey(
  userId: string,
  db: Queryable = pool,
): Promise<{ key: string; updatedAt: number } | null> {
  const row = await queryOne<{ avatar_key: string | null; avatar_updated_at: string | number | null }>(
    "SELECT avatar_key, avatar_updated_at FROM users WHERE id = $1",
    [userId],
    db,
  );
  if (!row || row.avatar_key === null) return null;
  return { key: row.avatar_key, updatedAt: Number(row.avatar_updated_at ?? 0) };
}

/** Reassigns content owned by a departing user to each board's owner (keeps boards intact). */
export async function reassignUserContent(userId: string, db: Queryable = pool): Promise<void> {
  await db.query(
    `UPDATE uploads SET user_id = boards.owner_id
       FROM boards WHERE uploads.board_id = boards.id AND uploads.user_id = $1`,
    [userId],
  );
  await db.query(
    `UPDATE invites SET created_by = boards.owner_id
       FROM boards WHERE invites.board_id = boards.id AND invites.created_by = $1`,
    [userId],
  );
}
