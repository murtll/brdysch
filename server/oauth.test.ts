import { createHash, generateKeyPairSync, sign as cryptoSign, type KeyObject } from "node:crypto";
import type { FastifyInstance } from "fastify";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import type * as GoogleModule from "./auth/google";
import type * as DbModule from "./db/index";
import { createTestBucket, createTestSchema, dropTestBucket, type TestSchema } from "./db/testHelpers";

const CLIENT_ID = "oauth-test-client.apps.googleusercontent.com";

function b64url(value: string | Buffer): string {
  return Buffer.from(value).toString("base64url");
}

interface KeyFixture {
  privateKey: KeyObject;
  jwk: { kid: string; kty: string; n?: string; e?: string };
}

function makeKey(kid: string): KeyFixture {
  const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  const jwk = publicKey.export({ format: "jwk" }) as { kty: string; n?: string; e?: string };
  return { privateKey, jwk: { ...jwk, kid } };
}

function signToken(key: KeyFixture, claims: Record<string, unknown>): string {
  const signingInput = `${b64url(JSON.stringify({ alg: "RS256", typ: "JWT", kid: key.jwk.kid }))}.${b64url(JSON.stringify(claims))}`;
  return `${signingInput}.${b64url(cryptoSign("RSA-SHA256", Buffer.from(signingInput), key.privateKey))}`;
}

function claimsFor(profile: { sub: string; email: string; name: string; nonce: string; emailVerified?: boolean }) {
  return {
    iss: "https://accounts.google.com",
    aud: CLIENT_ID,
    sub: profile.sub,
    email: profile.email,
    email_verified: profile.emailVerified !== false,
    name: profile.name,
    nonce: profile.nonce,
    exp: Math.floor(Date.now() / 1000) + 600,
  };
}

let app: FastifyInstance;
let google: typeof GoogleModule;
let schema: TestSchema;
let store: typeof DbModule;
let bucket: string;
const key = makeKey("oauth-kid-1");

// Google's token endpoint and JWKS are stubbed; each test picks the profile the token endpoint returns.
let nextProfile: { sub: string; email: string; name: string; emailVerified?: boolean } | null = null;
let lastTokenRequest: URLSearchParams | null = null;

function stubGoogle(): void {
  vi.stubGlobal("fetch", async (input: string | URL, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input.toString();
    if (url.includes("certs")) {
      return new Response(JSON.stringify({ keys: [key.jwk] }), { status: 200 });
    }
    if (url.includes("token") && nextProfile !== null) {
      lastTokenRequest = new URLSearchParams(String(init?.body ?? ""));
      // The nonce comes from the state cookie, so mint the ID token with the nonce from the auth request.
      const nonce = lastNonce;
      return new Response(JSON.stringify({ id_token: signToken(key, claimsFor({ ...nextProfile, nonce })) }), {
        status: 200,
      });
    }
    return new Response("not found", { status: 404 });
  });
}

let lastNonce = "";

function cookieFrom(response: { headers: Record<string, unknown> }, name: string): string {
  const header = response.headers["set-cookie"];
  const values = Array.isArray(header) ? header : [header];
  const cookie = values.find((value) => typeof value === "string" && value.startsWith(`${name}=`));
  if (typeof cookie !== "string") throw new Error(`expected a ${name} cookie`);
  return cookie.split(";")[0] ?? "";
}

async function beginGoogleFlow(next = "/boards"): Promise<{ state: string; cookie: string; challenge: string }> {
  const started = await app.inject({
    method: "GET",
    url: `/api/auth/google/start?next=${encodeURIComponent(next)}`,
    headers: { host: "brdysch.test" },
  });
  expect(started.statusCode).toBe(302);
  const location = new URL(String(started.headers["location"]));
  const state = location.searchParams.get("state") ?? "";
  lastNonce = location.searchParams.get("nonce") ?? "";
  return {
    state,
    cookie: cookieFrom(started, "oauth_state"),
    challenge: location.searchParams.get("code_challenge") ?? "",
  };
}

describe("google oauth", () => {
  beforeAll(async () => {
    process.env["COOKIE_SECURE"] = "false";
    process.env["GOOGLE_CLIENT_ID"] = CLIENT_ID;
    process.env["GOOGLE_CLIENT_SECRET"] = "oauth-test-secret";
    delete process.env["GOOGLE_REDIRECT_URI"];
    schema = await createTestSchema("oauth");
    bucket = createTestBucket("oauth");
    store = await import("./db/index");
    google = await import("./auth/google");
    const { buildApp } = await import("./app");
    app = await buildApp();
    await app.ready();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    nextProfile = null;
    lastTokenRequest = null;
    google.resetGoogleJwksCache();
  });

  afterAll(async () => {
    await app.close();
    await store.closeDb();
    await dropTestBucket(bucket);
    await schema.cleanup();
  });

  it("advertises Google sign-in as available", async () => {
    const response = await app.inject({ method: "GET", url: "/api/auth/providers" });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ google: true });
  });

  it("redirects to Google with PKCE, state and nonce and sets the state cookie", async () => {
    const started = await app.inject({
      method: "GET",
      url: "/api/auth/google/start?next=%2Fb%2Fboard-1",
      headers: { host: "brdysch.test" },
    });
    expect(started.statusCode).toBe(302);
    const location = new URL(String(started.headers["location"]));
    expect(location.origin + location.pathname).toBe("https://accounts.google.com/o/oauth2/v2/auth");
    expect(location.searchParams.get("client_id")).toBe(CLIENT_ID);
    expect(location.searchParams.get("redirect_uri")).toBe("http://brdysch.test/api/auth/google/callback");
    expect(location.searchParams.get("code_challenge_method")).toBe("S256");
    expect(location.searchParams.get("state")).not.toBe("");
    expect(location.searchParams.get("nonce")).not.toBe("");
    const cookie = String(started.headers["set-cookie"]);
    expect(cookie).toContain("oauth_state=");
    expect(cookie).toContain("HttpOnly");
    // The post-login target is carried in the signed-in state cookie, not the Google URL.
    expect(location.toString()).not.toContain("board-1");
  });

  it("signs in a new Google user, links the identity and sets the session cookie", async () => {
    stubGoogle();
    nextProfile = { sub: "google-sub-new", email: "New.Teacher@Example.com", name: "New Teacher" };
    const flow = await beginGoogleFlow("/b/board-42");

    const callback = await app.inject({
      method: "GET",
      url: `/api/auth/google/callback?code=auth-code&state=${encodeURIComponent(flow.state)}`,
      headers: { host: "brdysch.test", cookie: flow.cookie },
    });
    expect(callback.statusCode).toBe(302);
    expect(callback.headers["location"]).toBe("/b/board-42");
    expect(String(callback.headers["set-cookie"])).toContain("sid=");
    // PKCE: the verifier sent to Google hashes to the challenge from the authorization request.
    expect(lastTokenRequest?.get("code_verifier")).not.toBeNull();
    expect(createHash("sha256").update(lastTokenRequest?.get("code_verifier") ?? "").digest("base64url")).toBe(flow.challenge);
    expect(lastTokenRequest?.get("redirect_uri")).toBe("http://brdysch.test/api/auth/google/callback");

    const users = await store.query<{ id: string; email: string; name: string; email_verified_at: string | null }>(
      "SELECT id, email, name, email_verified_at FROM users WHERE lower(email) = $1",
      ["new.teacher@example.com"],
    );
    expect(users).toHaveLength(1);
    expect(users[0]?.name).toBe("New Teacher");
    expect(users[0]?.email_verified_at).not.toBeNull();

    const identities = await store.query<{ subject: string; user_id: string }>(
      "SELECT subject, user_id FROM user_identities WHERE provider = 'google'",
    );
    expect(identities).toEqual([{ subject: "google-sub-new", user_id: users[0]?.id }]);

    // The session cookie from the callback is a working session.
    const sid = cookieFrom(callback, "sid");
    const me = await app.inject({ method: "GET", url: "/api/auth/me", headers: { cookie: sid } });
    expect(me.statusCode).toBe(200);
    expect((me.json() as { user: { email: string } }).user.email).toBe("new.teacher@example.com");
  });

  it("signs the same Google subject into the same account on a later login", async () => {
    stubGoogle();
    nextProfile = { sub: "google-sub-new", email: "new.teacher@example.com", name: "Renamed Teacher" };
    const flow = await beginGoogleFlow();
    const callback = await app.inject({
      method: "GET",
      url: `/api/auth/google/callback?code=again&state=${encodeURIComponent(flow.state)}`,
      headers: { host: "brdysch.test", cookie: flow.cookie },
    });
    expect(callback.statusCode).toBe(302);
    expect(callback.headers["location"]).toBe("/boards");
    const users = await store.query<{ id: string }>("SELECT id FROM users WHERE lower(email) = $1", [
      "new.teacher@example.com",
    ]);
    expect(users).toHaveLength(1);
    const identities = await store.query<{ user_id: string }>("SELECT user_id FROM user_identities");
    expect(identities).toHaveLength(1);
    expect(identities[0]?.user_id).toBe(users[0]?.id);
  });

  it("links Google to an existing local account with the same email and marks it verified", async () => {
    await store.query(
      "INSERT INTO users (id, email, name, password_hash, email_verified_at, created_at) VALUES ($1, $2, $3, $4, NULL, $5)",
      ["local-user-1", "local@example.com", "Local User", "scrypt$16384$8$1$x$y", Date.now()],
    );
    stubGoogle();
    nextProfile = { sub: "google-sub-local", email: "local@example.com", name: "Local User" };
    const flow = await beginGoogleFlow();
    const callback = await app.inject({
      method: "GET",
      url: `/api/auth/google/callback?code=code&state=${encodeURIComponent(flow.state)}`,
      headers: { host: "brdysch.test", cookie: flow.cookie },
    });
    expect(callback.statusCode).toBe(302);
    expect(callback.headers["location"]).toBe("/boards");

    const rows = await store.query<{ id: string; email_verified_at: string | null }>(
      "SELECT id, email_verified_at FROM users WHERE lower(email) = $1",
      ["local@example.com"],
    );
    expect(rows).toHaveLength(1);
    expect(rows[0]?.id).toBe("local-user-1");
    expect(rows[0]?.email_verified_at).not.toBeNull();
    const links = await store.query<{ user_id: string }>(
      "SELECT user_id FROM user_identities WHERE provider = 'google' AND subject = 'google-sub-local'",
    );
    expect(links).toEqual([{ user_id: "local-user-1" }]);
  });

  it("rejects a callback whose state does not match the cookie", async () => {
    stubGoogle();
    nextProfile = { sub: "google-sub-csrf", email: "csrf@example.com", name: "CSRF" };
    const flow = await beginGoogleFlow();
    const callback = await app.inject({
      method: "GET",
      url: `/api/auth/google/callback?code=code&state=wrong-${flow.state}`,
      headers: { host: "brdysch.test", cookie: flow.cookie },
    });
    expect(callback.statusCode).toBe(302);
    expect(String(callback.headers["location"])).toMatch(/^\/login\?error=oauth_failed/);
    expect(callback.headers["set-cookie"]).not.toBeUndefined();
    expect(String(callback.headers["set-cookie"])).not.toContain("sid=");
    const users = await store.query("SELECT id FROM users WHERE lower(email) = $1", ["csrf@example.com"]);
    expect(users).toHaveLength(0);
  });

  it("rejects a callback without the state cookie", async () => {
    stubGoogle();
    nextProfile = { sub: "google-sub-nocookie", email: "nocookie@example.com", name: "No Cookie" };
    const flow = await beginGoogleFlow();
    const callback = await app.inject({
      method: "GET",
      url: `/api/auth/google/callback?code=code&state=${encodeURIComponent(flow.state)}`,
      headers: { host: "brdysch.test" },
    });
    expect(callback.statusCode).toBe(302);
    expect(String(callback.headers["location"])).toMatch(/^\/login\?error=oauth_failed/);
    const users = await store.query("SELECT id FROM users WHERE lower(email) = $1", ["nocookie@example.com"]);
    expect(users).toHaveLength(0);
  });

  it("refuses a Google account whose email is not verified", async () => {
    stubGoogle();
    nextProfile = { sub: "google-sub-unverified", email: "unverified@example.com", name: "Unverified", emailVerified: false };
    const flow = await beginGoogleFlow();
    const callback = await app.inject({
      method: "GET",
      url: `/api/auth/google/callback?code=code&state=${encodeURIComponent(flow.state)}`,
      headers: { host: "brdysch.test", cookie: flow.cookie },
    });
    expect(callback.statusCode).toBe(302);
    expect(String(callback.headers["location"])).toMatch(/^\/login\?error=oauth_failed/);
    const users = await store.query("SELECT id FROM users WHERE lower(email) = $1", ["unverified@example.com"]);
    expect(users).toHaveLength(0);
  });

  it("does not allow password login for a Google-only account", async () => {
    stubGoogle();
    nextProfile = { sub: "google-sub-password", email: "google-only@example.com", name: "Google Only" };
    const flow = await beginGoogleFlow();
    const callback = await app.inject({
      method: "GET",
      url: `/api/auth/google/callback?code=code&state=${encodeURIComponent(flow.state)}`,
      headers: { host: "brdysch.test", cookie: flow.cookie },
    });
    expect(callback.headers["location"]).toBe("/boards");

    const login = await app.inject({
      method: "POST",
      url: "/api/auth/login",
      payload: { email: "google-only@example.com", password: "anything-here" },
    });
    expect(login.statusCode).toBe(401);
    expect(login.json()).toMatchObject({ error: { code: "invalid_credentials" } });
  });
});
