// Drops every table in the current schema (development helper). Run with DATABASE_URL set.
import { applyMigrations, closeDb, query } from "../server/db/index";
import { config } from "../server/lib/config";

await query("DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public;");
await applyMigrations();
console.log(`Reset database schema at ${config.databaseUrl.replace(/:[^:@/]+@/, ":***@")}`);
await closeDb();
