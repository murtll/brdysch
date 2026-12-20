// The sweeper only reclaims rows that resolveSession already refuses, so a wrong comparison here would
// silently end live sessions.

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type * as DbModule from "./index";
import type * as SessionsDb from "./sessions";
import { createTestSchema, type TestSchema } from "./testHelpers";

const USER_ID = "user-sweep";
const NOW = 1_700_000_000_000;

let schema: TestSchema;
let store: typeof DbModule;
let sessions: typeof SessionsDb;

beforeAll(async () => {
  schema = await createTestSchema("sess");
  store = await import("./index");
  await store.applyMigrations();
  sessions = await import("./sessions");
  await store.query("INSERT INTO users (id, email, name, password_hash, created_at) VALUES ($1, $2, $3, $4, $5)", [
    USER_ID,
    "sweep@example.com",
    "Sweeper",
    "seed",
    NOW,
  ]);
});

afterAll(async () => {
  await store.closeDb();
  await schema.cleanup();
});

describe("deleteExpiredSessions", () => {
  it("drops expired rows and keeps sessions that are still valid", async () => {
    await sessions.insertSession({ tokenHash: "expired", userId: USER_ID, createdAt: NOW, expiresAt: NOW - 1, userAgent: null });
    await sessions.insertSession({ tokenHash: "live", userId: USER_ID, createdAt: NOW, expiresAt: NOW + 1, userAgent: null });

    expect(await sessions.deleteExpiredSessions(NOW)).toBe(1);
    expect(await sessions.findSession("expired")).toBeNull();
    expect(await sessions.findSession("live")).toMatchObject({ userId: USER_ID, expiresAt: NOW + 1 });

    // Nothing left to sweep the second time around.
    expect(await sessions.deleteExpiredSessions(NOW)).toBe(0);
  });
});
