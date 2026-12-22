import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type * as DbModule from "./index";
import { createTestSchema, type TestSchema } from "./testHelpers";

const TABLE_NAMES = [
  "board_members",
  "boards",
  "elements",
  "email_change_codes",
  "email_verification_codes",
  "invites",
  "kysely_migration",
  "kysely_migration_lock",
  "sessions",
  "uploads",
  "user_identities",
  "users",
  "widget_responses",
];

let schema: TestSchema;
let store: typeof DbModule;

beforeAll(async () => {
  schema = await createTestSchema("mig");
  store = await import("./index");
  await store.applyMigrations();
});

afterAll(async () => {
  await store.closeDb();
  await schema.cleanup();
});

describe("migrations", () => {
  it("applies the numbered SQL files on a fresh schema and is idempotent", async () => {
    const outcome = await store.migrateToLatest(store.db);
    expect(outcome.error).toBeUndefined();
    // Already applied by applyMigrations() in beforeAll.
    expect(outcome.applied).toEqual([]);

    const tables = await store.query<{ table_name: string }>(
      `SELECT table_name FROM information_schema.tables WHERE table_schema = current_schema() ORDER BY table_name`,
    );
    expect(tables.map((row) => row.table_name)).toEqual(TABLE_NAMES);

    const history = await store.query<{ name: string }>("SELECT name FROM kysely_migration ORDER BY name");
    expect(history.map((row) => row.name)).toEqual([
      "0001_init",
      "0002_legacy_columns",
      "0003_cloze_to_fill_gaps",
      "0004_user_sidebar_position",
      "0005_theme_and_board_background",
      "0006_element_groups",
    ]);
  });

  it("reports no pending migrations after boot", async () => {
    const migrator = await import("./migrator");
    const provider = new migrator.SqlFileMigrationProvider();
    const available = (await provider.getMigrations()).map((migration) => migration.name).sort();
    const history = await store.query<{ name: string }>("SELECT name FROM kysely_migration ORDER BY name");
    expect(history.map((row) => row.name)).toEqual(available);
  });
});

describe("rev helpers", () => {
  async function createBoard(id: string): Promise<void> {
    await store.query("INSERT INTO users (id, email, name, password_hash, created_at) VALUES ($1, $2, $3, $4, $5)", [
      `user-${id}`,
      `${id}@example.com`,
      id,
      "hash",
      1,
    ]);
    await store.query(
      "INSERT INTO boards (id, title, owner_id, rev, created_at, updated_at) VALUES ($1, $2, $3, 0, $4, $5)",
      [id, id, `user-${id}`, 1, 1],
    );
  }

  it("bumpRev is monotonic per board and independent across boards", async () => {
    await createBoard("board-a");
    await createBoard("board-b");
    expect(await store.bumpRev("board-a")).toBe(1);
    expect(await store.bumpRev("board-a")).toBe(2);
    expect(await store.bumpRev("board-b")).toBe(1);
    expect(await store.bumpRev("board-a")).toBe(3);
  });

  it("an element written at rev 3 appears in listElementsSince(2)", async () => {
    await createBoard("board-c");
    await store.bumpRev("board-c");
    await store.bumpRev("board-c");
    const rev = await store.bumpRev("board-c");
    expect(rev).toBe(3);

    await store.query(
      `INSERT INTO elements (id, board_id, kind, x, y, w, h, z, data, created_by, version, rev, deleted, created_at, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::jsonb, $10, $11, $12, $13, $14, $15)`,
      ["el-3", "board-c", "sticky", 0, 0, 200, 200, 1, '{"text":"","color":"yellow"}', "user-board-c", 1, 3, false, 10, 10],
    );

    expect((await store.listElementsSince("board-c", 2)).map((element) => element.id)).toEqual(["el-3"]);
    expect(await store.listElementsSince("board-c", 3)).toEqual([]);
  });

  it("rowToElement restores the element shape from a row", () => {
    const element = store.rowToElement({
      id: "el-1",
      board_id: "board-c",
      kind: "sticky",
      x: 8,
      y: 16,
      w: 200,
      h: 120,
      z: 2,
      data: '{"text":"Hi","color":"blue"}',
      created_by: "user-board-c",
      version: 4,
      rev: 7,
      deleted: true,
      created_at: 100,
      updated_at: 200,
    });
    expect(element).toMatchObject({
      id: "el-1",
      boardId: "board-c",
      kind: "sticky",
      x: 8,
      y: 16,
      version: 4,
      rev: 7,
      deleted: true,
      data: { text: "Hi", color: "blue" },
    });
  });
});
