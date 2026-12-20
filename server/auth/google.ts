import { createHash, createPublicKey, randomBytes, verify as cryptoVerify } from "node:crypto";
import { config } from "../lib/config";

export const GOOGLE_AUTH_ENDPOINT = "https://accounts.google.com/o/oauth2/v2/auth";
export const GOOGLE_TOKEN_ENDPOINT = "https://oauth2.googleapis.com/token";
export const GOOGLE_JWKS_ENDPOINT = "https://www.googleapis.com/oauth2/v3/certs";

export const OAUTH_STATE_TTL_MS = 10 * 60 * 1000;

const ISSUERS = new Set(["accounts.google.com", "https://accounts.google.com"]);
const JWKS_CACHE_MS = 60 * 60 * 1000;

export interface GoogleConfig {
  clientId: string;
  clientSecret: string;
  redirectUri: string | null;
}

export function googleConfig(): GoogleConfig | null {
  const { clientId, clientSecret, redirectUri } = config.google;
  if (clientId === "" || clientSecret === "") return null;
  return { clientId, clientSecret, redirectUri: redirectUri === "" ? null : redirectUri };
}

export interface OAuthState {
  state: string;
  verifier: string;
  nonce: string;
  next: string;
}

export function createOAuthState(next: string): OAuthState {
  return {
    state: randomBytes(32).toString("base64url"),
    verifier: randomBytes(32).toString("base64url"),
    nonce: randomBytes(16).toString("base64url"),
    next,
  };
}

export function codeChallenge(verifier: string): string {
  return createHash("sha256").update(verifier).digest("base64url");
}

/** Only same-origin absolute paths may be used as a post-login redirect target. */
export function safeNextPath(raw: string | null | undefined): string {
  if (typeof raw !== "string" || !raw.startsWith("/") || raw.startsWith("//") || raw.includes("\\")) return "/boards";
  return raw;
}

export function buildAuthUrl(opts: {
  clientId: string;
  redirectUri: string;
  state: string;
  nonce: string;
  verifier: string;
}): string {
  const params = new URLSearchParams({
    client_id: opts.clientId,
    redirect_uri: opts.redirectUri,
    response_type: "code",
    scope: "openid email profile",
    state: opts.state,
    nonce: opts.nonce,
    code_challenge: codeChallenge(opts.verifier),
    code_challenge_method: "S256",
    prompt: "select_account",
  });
  return `${GOOGLE_AUTH_ENDPOINT}?${params.toString()}`;
}

export interface GoogleClaims {
  sub: string;
  email: string;
  emailVerified: boolean;
  name: string;
}

interface JwtParts {
  header: Record<string, unknown>;
  payload: Record<string, unknown>;
  signingInput: string;
  signature: Buffer;
}

function decodeJwt(token: string): JwtParts | null {
  const parts = token.split(".");
  if (parts.length !== 3) return null;
  const [headerB64, payloadB64, signatureB64] = parts as [string, string, string];
  try {
    const header = JSON.parse(Buffer.from(headerB64, "base64url").toString("utf8")) as unknown;
    const payload = JSON.parse(Buffer.from(payloadB64, "base64url").toString("utf8")) as unknown;
    if (typeof header !== "object" || header === null || typeof payload !== "object" || payload === null) return null;
    return {
      header: header as Record<string, unknown>,
      payload: payload as Record<string, unknown>,
      signingInput: `${headerB64}.${payloadB64}`,
      signature: Buffer.from(signatureB64, "base64url"),
    };
  } catch {
    return null;
  }
}

interface Jwk {
  kid?: string;
  kty?: string;
  n?: string;
  e?: string;
}

let jwksCache: { keys: Jwk[]; fetchedAt: number } | null = null;

async function googleJwks(forceRefresh: boolean): Promise<Jwk[]> {
  if (!forceRefresh && jwksCache !== null && Date.now() - jwksCache.fetchedAt < JWKS_CACHE_MS) {
    return jwksCache.keys;
  }
  const response = await fetch(GOOGLE_JWKS_ENDPOINT);
  if (!response.ok) throw new Error(`Google JWKS request failed with ${response.status}`);
  const body = (await response.json()) as { keys?: Jwk[] };
  const keys = Array.isArray(body.keys) ? body.keys : [];
  jwksCache = { keys, fetchedAt: Date.now() };
  return keys;
}

async function verifySignature(parts: JwtParts): Promise<boolean> {
  if (parts.header["alg"] !== "RS256") return false;
  const kid = typeof parts.header["kid"] === "string" ? parts.header["kid"] : "";
  if (kid === "") return false;
  let keys = await googleJwks(false);
  let jwk = keys.find((key) => key.kid === kid && key.kty === "RSA");
  if (!jwk) {
    keys = await googleJwks(true);
    jwk = keys.find((key) => key.kid === kid && key.kty === "RSA");
  }
  if (!jwk) return false;
  try {
    const key = createPublicKey({ key: jwk as { kty: string; n?: string; e?: string }, format: "jwk" });
    return cryptoVerify("RSA-SHA256", Buffer.from(parts.signingInput), key, parts.signature);
  } catch {
    return false;
  }
}

/** Validates Google's ID token (signature via JWKS + issuer/audience/nonce/expiry) and returns the profile. */
export async function verifyGoogleIdToken(
  token: string,
  expected: { clientId: string; nonce: string },
): Promise<GoogleClaims | null> {
  const parts = decodeJwt(token);
  if (!parts) return null;
  const claims = parts.payload;
  const iss = claims["iss"];
  if (typeof iss !== "string" || !ISSUERS.has(iss)) return null;
  if (claims["aud"] !== expected.clientId) return null;
  const exp = typeof claims["exp"] === "number" ? claims["exp"] : NaN;
  if (!Number.isFinite(exp) || exp * 1000 <= Date.now() - 60_000) return null;
  if (claims["nonce"] !== expected.nonce) return null;
  const sub = typeof claims["sub"] === "string" ? claims["sub"] : "";
  if (sub === "" || sub.length > 255) return null;
  if (!(await verifySignature(parts))) return null;
  const email = typeof claims["email"] === "string" ? claims["email"].trim().toLowerCase() : "";
  if (email === "" || email.length > 254 || !email.includes("@")) return null;
  const emailVerified = claims["email_verified"] === true || claims["email_verified"] === "true";
  const rawName = typeof claims["name"] === "string" && claims["name"].trim() !== "" ? claims["name"] : email.split("@")[0] ?? "User";
  return { sub, email, emailVerified, name: rawName.trim().slice(0, 60) };
}

export interface TokenResponse {
  idToken: string;
}

export async function exchangeGoogleCode(opts: {
  code: string;
  clientId: string;
  clientSecret: string;
  redirectUri: string;
  verifier: string;
}): Promise<TokenResponse | null> {
  const body = new URLSearchParams({
    code: opts.code,
    client_id: opts.clientId,
    client_secret: opts.clientSecret,
    redirect_uri: opts.redirectUri,
    grant_type: "authorization_code",
    code_verifier: opts.verifier,
  });
  const response = await fetch(GOOGLE_TOKEN_ENDPOINT, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" },
    body: body.toString(),
  });
  if (!response.ok) return null;
  const payload = (await response.json()) as { id_token?: unknown };
  return typeof payload.id_token === "string" && payload.id_token !== "" ? { idToken: payload.id_token } : null;
}

/** Google's token endpoint is only called over HTTPS; tests reset the cached JWKS between cases. */
export function resetGoogleJwksCache(): void {
  jwksCache = null;
}
