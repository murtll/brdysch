import { sql } from "kysely";
import type { SidebarPosition, Theme, UserPublic } from "../../shared/types";
import { db, type Db } from "./index";

export interface UserRow {
  id: string;
  email: string;
  name: string;
  password_hash: string;
  email_verified_at: string | number | null;
  avatar_key: string | null;
  avatar_updated_at: string | number | null;
  sidebar_position: SidebarPosition;
  theme: Theme;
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
    sidebarPosition: row.sidebar_position,
    theme: row.theme,
    createdAt: Number(row.created_at),
  };
}

export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

export async function findUserById(id: string, conn: Db = db): Promise<UserPublic | null> {
  const row = await conn.selectFrom("users").selectAll().where("id", "=", id).executeTakeFirst();
  return row ? rowToUserPublic(row as UserRow) : null;
}

export async function findUserByEmail(email: string, conn: Db = db): Promise<UserPublic | null> {
  const row = await conn
    .selectFrom("users")
    .selectAll()
    .where(sql<boolean>`lower(email) = ${normalizeEmail(email)}`)
    .executeTakeFirst();
  return row ? rowToUserPublic(row as UserRow) : null;
}

export async function findCredentialByEmail(
  email: string,
  conn: Db = db,
): Promise<{ user: UserPublic; passwordHash: string; emailVerifiedAt: number | null } | null> {
  const row = await conn
    .selectFrom("users")
    .selectAll()
    .where(sql<boolean>`lower(email) = ${normalizeEmail(email)}`)
    .executeTakeFirst();
  return row
    ? {
        user: rowToUserPublic(row as UserRow),
        passwordHash: row.password_hash,
        emailVerifiedAt: row.email_verified_at === null ? null : Number(row.email_verified_at),
      }
    : null;
}

export async function findCredentialById(
  userId: string,
  conn: Db = db,
): Promise<{ user: UserPublic; passwordHash: string } | null> {
  const row = await conn.selectFrom("users").selectAll().where("id", "=", userId).executeTakeFirst();
  return row ? { user: rowToUserPublic(row as UserRow), passwordHash: row.password_hash } : null;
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
  conn: Db = db,
): Promise<UserPublic> {
  const email = normalizeEmail(input.email);
  await conn
    .insertInto("users")
    .values({
      id: input.id,
      email,
      name: input.name,
      password_hash: input.passwordHash,
      email_verified_at: input.emailVerified === true ? input.createdAt : null,
      sidebar_position: "left",
      theme: "light",
      created_at: input.createdAt,
    })
    .execute();
  return {
    id: input.id,
    email,
    name: input.name,
    avatarUrl: null,
    sidebarPosition: "left",
    theme: "light",
    createdAt: input.createdAt,
  };
}

export async function deleteUser(userId: string, conn: Db = db): Promise<void> {
  await conn.deleteFrom("users").where("id", "=", userId).execute();
}

export async function markEmailVerified(userId: string, verifiedAt: number, conn: Db = db): Promise<void> {
  await conn
    .updateTable("users")
    .set({ email_verified_at: verifiedAt })
    .where("id", "=", userId)
    .where("email_verified_at", "is", null)
    .execute();
}

export async function updateUserName(userId: string, name: string, conn: Db = db): Promise<UserPublic | null> {
  await conn.updateTable("users").set({ name }).where("id", "=", userId).execute();
  return findUserById(userId, conn);
}

export async function updateUserSidebarPosition(
  userId: string,
  position: SidebarPosition,
  conn: Db = db,
): Promise<UserPublic | null> {
  await conn.updateTable("users").set({ sidebar_position: position }).where("id", "=", userId).execute();
  return findUserById(userId, conn);
}

export async function updateUserTheme(
  userId: string,
  theme: Theme,
  conn: Db = db,
): Promise<UserPublic | null> {
  await conn.updateTable("users").set({ theme }).where("id", "=", userId).execute();
  return findUserById(userId, conn);
}

export async function updateUserPasswordHash(
  userId: string,
  passwordHash: string,
  conn: Db = db,
): Promise<void> {
  await conn.updateTable("users").set({ password_hash: passwordHash }).where("id", "=", userId).execute();
}

/** Switches the login address; the code that proved ownership was sent to the new inbox. */
export async function updateUserEmail(
  userId: string,
  email: string,
  verifiedAt: number,
  conn: Db = db,
): Promise<UserPublic | null> {
  await conn
    .updateTable("users")
    .set({ email: normalizeEmail(email), email_verified_at: verifiedAt })
    .where("id", "=", userId)
    .execute();
  return findUserById(userId, conn);
}

export async function setUserAvatar(
  userId: string,
  key: string | null,
  updatedAt: number,
  conn: Db = db,
): Promise<UserPublic | null> {
  await conn
    .updateTable("users")
    .set({ avatar_key: key, avatar_updated_at: updatedAt })
    .where("id", "=", userId)
    .execute();
  return findUserById(userId, conn);
}

export async function findAvatarKey(
  userId: string,
  conn: Db = db,
): Promise<{ key: string; updatedAt: number } | null> {
  const row = await conn
    .selectFrom("users")
    .select(["avatar_key", "avatar_updated_at"])
    .where("id", "=", userId)
    .executeTakeFirst();
  if (!row || row.avatar_key === null) return null;
  return { key: row.avatar_key, updatedAt: Number(row.avatar_updated_at ?? 0) };
}

/** Reassigns content owned by a departing user to each board's owner (keeps boards intact). */
export async function reassignUserContent(userId: string, conn: Db = db): Promise<void> {
  await conn
    .updateTable("uploads")
    .from("boards")
    .set({ user_id: (eb) => eb.ref("boards.owner_id") })
    .whereRef("uploads.board_id", "=", "boards.id")
    .where("uploads.user_id", "=", userId)
    .execute();
  await conn
    .updateTable("invites")
    .from("boards")
    .set({ created_by: (eb) => eb.ref("boards.owner_id") })
    .whereRef("invites.board_id", "=", "boards.id")
    .where("invites.created_by", "=", userId)
    .execute();
}
