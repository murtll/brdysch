// Forward-only SQL migrations. Files live in server/db/migrations as NNNN_name.sql and run in
// filename order; applied names are kept in `kysely_migration` (same table Kysely's Migrator uses).
//
// Kysely's Migrator is not used directly: its introspection scans pg_catalog for tables in EVERY
// schema of the database to decide whether its bookkeeping tables exist, so a schema dropped
// concurrently by another process (parallel tests) makes a migration fail with "schema does not
// exist". Here the bookkeeping tables are created with IF NOT EXISTS and history is read with a
// direct SELECT, while a Postgres advisory lock still serialises concurrent boots.

import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { CompiledQuery, sql, type Kysely } from "kysely";
import type { Database } from "./schema";

const MIGRATIONS_DIR = fileURLToPath(new URL("./migrations", import.meta.url));
const BASELINE = "0001_init";
const MIGRATION_FILE_RE = /^(\d{4}_[a-z0-9_]+)\.sql$/;
// Arbitrary constant shared by every process migrating the same database.
const MIGRATION_LOCK_KEY = 4_820_731_901;

export interface SqlMigration {
  name: string;
  sql: string;
}

export class SqlFileMigrationProvider {
  constructor(private readonly folder: string = MIGRATIONS_DIR) {}

  /** SQL files in numeric order. */
  async getMigrations(): Promise<SqlMigration[]> {
    const files = (await readdir(this.folder)).filter((name) => MIGRATION_FILE_RE.test(name)).sort();
    const migrations: SqlMigration[] = [];
    for (const file of files) {
      const name = MIGRATION_FILE_RE.exec(file)?.[1];
      if (!name) continue;
      migrations.push({ name, sql: await readFile(join(this.folder, file), "utf8") });
    }
    return migrations;
  }
}

async function currentSchema(executor: Kysely<Database>): Promise<string | undefined> {
  const result = await sql<{ schema: string | null }>`SELECT current_schema() AS schema`.execute(executor);
  return result.rows[0]?.schema ?? undefined;
}

async function ensureBookkeepingTables(executor: Kysely<Database>): Promise<void> {
  await executor.executeQuery(
    CompiledQuery.raw(
      `CREATE TABLE IF NOT EXISTS kysely_migration (
         name varchar(255) NOT NULL PRIMARY KEY,
         timestamp varchar(255) NOT NULL
       );
       CREATE TABLE IF NOT EXISTS kysely_migration_lock (
         id varchar(255) NOT NULL PRIMARY KEY,
         is_locked integer NOT NULL DEFAULT 0
       );`,
    ),
  );
}

async function appliedNames(executor: Kysely<Database>): Promise<Set<string>> {
  const rows = await sql<{ name: string }>`SELECT name FROM kysely_migration ORDER BY name`.execute(executor);
  return new Set(rows.rows.map((row) => row.name));
}

/**
 * A database created before the migrator existed has the full schema but no history: record the
 * baseline as applied instead of replaying it (0002 and 0003 are idempotent and still run).
 */
async function stampBaselineIfLegacy(executor: Kysely<Database>): Promise<void> {
  const applied = await appliedNames(executor);
  if (applied.size > 0) return;
  const legacy = await sql<{ users: string | null }>`SELECT to_regclass('users')::text AS users`.execute(executor);
  if (legacy.rows[0]?.users === null) return;
  await sql`
    INSERT INTO kysely_migration (name, timestamp)
    VALUES (${BASELINE}, ${new Date().toISOString()})
    ON CONFLICT (name) DO NOTHING
  `.execute(executor);
}

export interface MigrateOutcome {
  applied: string[];
  error?: unknown;
}

async function runPending(executor: Kysely<Database>): Promise<MigrateOutcome> {
  await ensureBookkeepingTables(executor);
  await stampBaselineIfLegacy(executor);
  const applied = await appliedNames(executor);
  const migrations = await new SqlFileMigrationProvider().getMigrations();
  const done: string[] = [];
  for (const migration of migrations) {
    if (applied.has(migration.name)) continue;
    await executor.transaction().execute(async (trx) => {
      await trx.executeQuery(CompiledQuery.raw(migration.sql));
      await sql`
        INSERT INTO kysely_migration (name, timestamp)
        VALUES (${migration.name}, ${new Date().toISOString()})
      `.execute(trx);
    });
    done.push(migration.name);
  }
  return { applied: done };
}

/** Runs pending migrations under a Postgres advisory lock on one dedicated connection. */
export async function migrateToLatest(executor: Kysely<Database>): Promise<MigrateOutcome> {
  try {
    return await executor.connection().execute(async (conn) => {
      await sql`SELECT pg_advisory_lock(${sql.lit(MIGRATION_LOCK_KEY)})`.execute(conn);
      try {
        return await runPending(conn);
      } finally {
        await sql`SELECT pg_advisory_unlock(${sql.lit(MIGRATION_LOCK_KEY)})`.execute(conn).catch(() => undefined);
      }
    });
  } catch (error) {
    return { applied: [], error };
  }
}

/** Boot entry point: applies all pending migrations against the default handle and throws on failure. */
export async function applyMigrations(executor?: Kysely<Database>): Promise<void> {
  const target = executor ?? (await import("./connection")).db;
  const outcome = await migrateToLatest(target);
  if (outcome.error) throw outcome.error;
}

export { currentSchema };
