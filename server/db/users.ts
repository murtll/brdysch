import type { UserPublic } from "../../shared/types";
import { pool, queryOne, type Queryable } from "./index";

export interface UserRow {
  id: string;
  email: string;
  name: string;
  password_hash: string;
  created_at: string | number;
}

export function rowToUserPublic(row: UserRow): UserPublic {
  return { id: row.id, email: row.email, name: row.name, createdAt: Number(row.created_at) };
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
): Promise<{ user: UserPublic; passwordHash: string } | null> {
  const row = await queryOne<UserRow>("SELECT * FROM users WHERE lower(email) = $1", [normalizeEmail(email)], db);
  return row ? { user: rowToUserPublic(row), passwordHash: row.password_hash } : null;
}

export async function insertUser(
  input: { id: string; email: string; name: string; passwordHash: string; createdAt: number },
  db: Queryable = pool,
): Promise<UserPublic> {
  const email = normalizeEmail(input.email);
  await db.query("INSERT INTO users (id, email, name, password_hash, created_at) VALUES ($1, $2, $3, $4, $5)", [
    input.id,
    email,
    input.name,
    input.passwordHash,
    input.createdAt,
  ]);
  return { id: input.id, email, name: input.name, createdAt: input.createdAt };
}
