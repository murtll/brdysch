import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type * as DbModule from "../db/index";
import { createTestBucket, createTestSchema, dropTestBucket, type TestSchema } from "../db/testHelpers";
import type * as AppModule from "../app";

let app: Awaited<ReturnType<typeof AppModule.buildApp>>;
let schema: TestSchema;
let store: typeof DbModule;
let bucket: string;

describe("google oauth disabled", () => {
  beforeAll(async () => {
    delete process.env["GOOGLE_CLIENT_ID"];
    delete process.env["GOOGLE_CLIENT_SECRET"];
    schema = await createTestSchema("oauthoff");
    bucket = createTestBucket("oauthoff");
    store = await import("../db/index");
    const { buildApp } = await import("../app");
    app = await buildApp();
    await app.ready();
  });

  afterAll(async () => {
    await app.close();
    await store.closeDb();
    await dropTestBucket(bucket);
    await schema.cleanup();
  });

  it("reports Google as unavailable and rejects the start endpoint", async () => {
    const providers = await app.inject({ method: "GET", url: "/api/auth/providers" });
    expect(providers.statusCode).toBe(200);
    expect(providers.json()).toEqual({ google: false });

    const start = await app.inject({ method: "GET", url: "/api/auth/google/start", headers: { host: "brdysch.test" } });
    expect(start.statusCode).toBe(302);
    expect(String(start.headers["location"])).toMatch(/^\/login\?error=oauth_unavailable/);
    expect(String(start.headers["set-cookie"] ?? "")).not.toContain("oauth_state=");
  });
});
