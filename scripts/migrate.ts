// Applies pending SQL migrations (server/db/migrations) and exits. The server also does this at boot.
import { applyMigrations, closeDb, db, migrateToLatest } from "../server/db/index";
import { config } from "../server/lib/config";

const outcome = await migrateToLatest(db);
if (outcome.error) {
  console.error("Migration failed:", outcome.error);
  await closeDb();
  process.exit(1);
}
await applyMigrations(db);
console.log(
  outcome.applied.length > 0
    ? `Applied ${outcome.applied.length} migration(s): ${outcome.applied.join(", ")}`
    : `Database is up to date (${config.databaseUrl.replace(/:[^:@/]+@/, ":***@")})`,
);
await closeDb();
