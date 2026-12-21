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
  it("creates the 11 tables in the test schema and is idempotent", async () => {
    await store.applyMigrations();
    const tables = await store.query<{ table_name: string }>(
      `SELECT table_name FROM information_schema.tables WHERE table_schema = current_schema() ORDER BY table_name`,
    );
    expect(tables.map((row) => row.table_name)).toEqual(TABLE_NAMES);
  });
});

describe("legacy widget rename", () => {
  it("moves old cloze elements and responses to fill-gaps", async () => {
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

    const elements = await store.query<{ kind: string }>("SELECT kind FROM elements WHERE id = $1", ["el-legacy"]);
    expect(elements[0]?.kind).toBe("fill-gaps");
    const rows = await store.query<{ payload: { kind: string } }>(
      "SELECT payload FROM widget_responses WHERE element_id = $1",
      ["el-legacy"],
    );
    expect(rows[0]?.payload.kind).toBe("fill-gaps");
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
