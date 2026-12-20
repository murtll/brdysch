import { createHash, generateKeyPairSync, sign as cryptoSign, type KeyObject } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  GOOGLE_JWKS_ENDPOINT,
  buildAuthUrl,
  codeChallenge,
  resetGoogleJwksCache,
  safeNextPath,
  verifyGoogleIdToken,
} from "./google";

const CLIENT_ID = "test-client-id.apps.googleusercontent.com";
const NONCE = "nonce-123";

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

function signToken(
  key: KeyFixture,
  claims: Record<string, unknown>,
  header: Record<string, unknown> = { alg: "RS256", typ: "JWT", kid: key.jwk.kid },
): string {
  const signingInput = `${b64url(JSON.stringify(header))}.${b64url(JSON.stringify(claims))}`;
  const signature = cryptoSign("RSA-SHA256", Buffer.from(signingInput), key.privateKey);
  return `${signingInput}.${b64url(signature)}`;
}

function validClaims(): Record<string, unknown> {
  return {
    iss: "https://accounts.google.com",
    aud: CLIENT_ID,
    sub: "google-subject-1",
    email: "teacher@example.com",
    email_verified: true,
    name: "Ms. Rivera",
    nonce: NONCE,
    exp: Math.floor(Date.now() / 1000) + 600,
  };
}

function stubJwks(keys: unknown[]): void {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => new Response(JSON.stringify({ keys }), { status: 200 })),
  );
}

describe("google oauth helpers", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    resetGoogleJwksCache();
  });

  it("only accepts same-origin paths as the post-login target", () => {
    expect(safeNextPath("/b/123?x=1")).toBe("/b/123?x=1");
    expect(safeNextPath("//evil.example")).toBe("/boards");
    expect(safeNextPath("https://evil.example")).toBe("/boards");
    expect(safeNextPath(null)).toBe("/boards");
    expect(safeNextPath("")).toBe("/boards");
    expect(safeNextPath("/\\evil")).toBe("/boards");
  });

  it("builds an authorization URL with PKCE, state and nonce", () => {
    const url = new URL(
      buildAuthUrl({ clientId: CLIENT_ID, redirectUri: "https://brdysch.online/api/auth/google/callback", state: "st", nonce: NONCE, verifier: "v" }),
    );
    expect(url.origin + url.pathname).toBe("https://accounts.google.com/o/oauth2/v2/auth");
    expect(url.searchParams.get("client_id")).toBe(CLIENT_ID);
    expect(url.searchParams.get("response_type")).toBe("code");
    expect(url.searchParams.get("scope")).toBe("openid email profile");
    expect(url.searchParams.get("state")).toBe("st");
    expect(url.searchParams.get("nonce")).toBe(NONCE);
    expect(url.searchParams.get("code_challenge_method")).toBe("S256");
    expect(url.searchParams.get("code_challenge")).toBe(createHash("sha256").update("v").digest("base64url"));
    expect(codeChallenge("v")).toBe(url.searchParams.get("code_challenge"));
  });

  it("accepts a correctly signed Google ID token", async () => {
    const key = makeKey("kid-1");
    stubJwks([key.jwk]);
    const token = signToken(key, validClaims());
    const claims = await verifyGoogleIdToken(token, { clientId: CLIENT_ID, nonce: NONCE });
    expect(claims).toMatchObject({ sub: "google-subject-1", email: "teacher@example.com", emailVerified: true, name: "Ms. Rivera" });
  });

  it("fetches the JWKS from Google's certs endpoint", async () => {
    const key = makeKey("kid-1");
    stubJwks([key.jwk]);
    await verifyGoogleIdToken(signToken(key, validClaims()), { clientId: CLIENT_ID, nonce: NONCE });
    expect(vi.mocked(fetch).mock.calls[0]?.[0]).toBe(GOOGLE_JWKS_ENDPOINT);
  });

  it("rejects a token signed by a key that is not in the JWKS", async () => {
    const trusted = makeKey("kid-1");
    const attacker = makeKey("kid-1");
    stubJwks([trusted.jwk]);
    expect(await verifyGoogleIdToken(signToken(attacker, validClaims()), { clientId: CLIENT_ID, nonce: NONCE })).toBeNull();
  });

  it("rejects a forged signature on a token with a known kid", async () => {
    const key = makeKey("kid-1");
    stubJwks([key.jwk]);
    const [header, payload] = signToken(key, validClaims()).split(".");
    const forged = `${header}.${payload}.${b64url("not-a-real-signature")}`;
    expect(await verifyGoogleIdToken(forged, { clientId: CLIENT_ID, nonce: NONCE })).toBeNull();
  });

  it("rejects tokens with a wrong nonce, audience, issuer or expired lifetime", async () => {
    const key = makeKey("kid-1");
    stubJwks([key.jwk]);
    const cases: Record<string, unknown>[] = [
      { ...validClaims(), nonce: "other-nonce" },
      { ...validClaims(), aud: "another-client" },
      { ...validClaims(), iss: "https://evil.example" },
      { ...validClaims(), exp: Math.floor(Date.now() / 1000) - 3600 },
    ];
    for (const claims of cases) {
      expect(await verifyGoogleIdToken(signToken(key, claims), { clientId: CLIENT_ID, nonce: NONCE })).toBeNull();
    }
  });

  it("rejects unsigned (alg none) tokens", async () => {
    const key = makeKey("kid-1");
    stubJwks([key.jwk]);
    const token = signToken(key, validClaims(), { alg: "none", kid: "kid-1" });
    expect(await verifyGoogleIdToken(token, { clientId: CLIENT_ID, nonce: NONCE })).toBeNull();
  });
});
