// A database created before the migrator existed: full schema present, no kysely_migration history.
// Boot must stamp 0001_init as applied, then run the later migrations (including the cloze data fix).

import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type * as DbModule from "./index";
import { createTestSchema, type TestSchema } from "./testHelpers";

let schema: TestSchema;
let store: typeof DbModule;

beforeAll(async () => {
  schema = await createTestSchema("miglegacy");
  store = await import("./index");
  const baseline = await readFile(fileURLToPath(new URL("./migrations/0001_init.sql", import.meta.url)), "utf8");
  await store.query(baseline);
  await store.query("INSERT INTO users (id, email, name, password_hash, created_at) VALUES ($1, $2, $3, $4, $5)", [
    "u-legacy",
    "legacy@example.com",
    "Legacy",
    "hash",
    1,
  ]);
  await store.query(
    "INSERT INTO boards (id, title, owner_id, rev, created_at, updated_at) VALUES ($1, $2, $3, 0, $4, $5)",
    ["b-legacy", "Legacy", "u-legacy", 1, 1],
  );
  await store.query(
    `INSERT INTO elements (id, board_id, kind, x, y, w, h, z, data, created_by, version, rev, deleted, created_at, updated_at)
     VALUES ($1, $2, 'cloze', 0, 0, 420, 260, 1, $3::jsonb, $4, 1, 1, false, 1, 1)`,
    ["el-legacy", "b-legacy", '{"title":"Gaps","template":"a ___ b","phase":"running"}', "u-legacy"],
  );
  await store.query(
    `INSERT INTO widget_responses (element_id, board_id, user_id, round, payload, score, max_score, updated_at)
     VALUES ($1, $2, $3, 0, $4::jsonb, 1, 1, 1)`,
    ["el-legacy", "b-legacy", "u-legacy", '{"kind":"cloze","answers":[]}'],
  );
  await store.applyMigrations();
});

afterAll(async () => {
  await store.closeDb();
  await schema.cleanup();
});

describe("legacy database upgrade", () => {
  it("stamps the baseline without replaying it and runs the later migrations", async () => {
    const history = await store.query<{ name: string }>("SELECT name FROM kysely_migration ORDER BY name");
    expect(history.map((row) => row.name)).toEqual([
      "0001_init",
      "0002_legacy_columns",
      "0003_cloze_to_fill_gaps",
      "0004_user_sidebar_position",
      "0005_theme_and_board_background",
      "0006_element_groups",
      "0007_external_id_auth",
      "0008_upload_sessions",
      "0009_drop_legacy_vocab_elements",
      "0010_invite_tokens",
    ]);
  });

  it("moves old cloze elements and responses to fill-gaps", async () => {
    const elements = await store.query<{ kind: string }>("SELECT kind FROM elements WHERE id = $1", ["el-legacy"]);
    expect(elements[0]?.kind).toBe("fill-gaps");
    const rows = await store.query<{ payload: { kind: string } }>(
      "SELECT payload FROM widget_responses WHERE element_id = $1",
      ["el-legacy"],
    );
    expect(rows[0]?.payload.kind).toBe("fill-gaps");
  });
});
