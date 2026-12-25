import type { FastifyInstance } from "fastify";
import { timingSafeEqual } from "node:crypto";
import {
  OAUTH_STATE_TTL_MS,
  buildAuthUrl,
  createOAuthState,
  exchangeGoogleCode,
  googleConfig,
  safeNextPath,
  verifyGoogleIdToken,
  type OAuthState,
} from "../auth/google";
import { MIN_PASSWORD_LENGTH, hashPassword, verifyPassword } from "../auth/password";
import {
  clearSessionCookie,
  createSession,
  parseCookie,
  destroySession,
  requireUser,
  sessionToken,
  setSessionCookie,
} from "../auth/session";
import { isVerificationCode } from "../auth/verification";
import { deleteUser, findCredentialByEmail, findUserByEmail, insertUser } from "../db/users";
import { config } from "../lib/config";
import { ApiError, requireString } from "../lib/errors";
import { newId } from "../lib/ids";
import { authRateLimiter, createSharedRateLimiter } from "../lib/rateLimit";
import { signInWithGoogle } from "../services/oauth";
import { confirmEmail, requestVerificationResend, sendVerificationCode } from "../services/verification";
import { LoginBody, RegisterBody, ResendVerificationBody, VerifyEmailBody } from "./schemas";

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function rateKey(email: string, ip: string): string {
  return `${email.trim().toLowerCase()}|${ip}`;
}

function validateEmail(value: string): string {
  const email = value.trim().toLowerCase();
  if (email.length > 254 || !EMAIL_RE.test(email)) {
    throw new ApiError("validation_error", "Enter a valid email address");
  }
  return email;
}

// Verification codes are tried and resent against a separate budget: 10 attempts / 15 min per email+IP,
// so a wrong code cannot be brute-forced and resending cannot be used to spam an inbox.
const verificationRateLimiter = createSharedRateLimiter("verification", { limit: 10, windowMs: 15 * 60 * 1000 });

const OAUTH_STATE_COOKIE = "oauth_state";
const OAUTH_COOKIE_PATH = "/api/auth/google";
const HOST_RE = /^[A-Za-z0-9.-]+(?::\d{1,5})?$/;

function oauthStateCookie(reply: Parameters<typeof clearSessionCookie>[0], value: string, maxAgeSec: number): void {
  reply.setCookie(OAUTH_STATE_COOKIE, value, {
    httpOnly: true,
    sameSite: "lax",
    secure: config.cookieSecure,
    path: OAUTH_COOKIE_PATH,
    maxAge: maxAgeSec,
  });
}

function encodeState(payload: OAuthState): string {
  return Buffer.from(JSON.stringify(payload)).toString("base64url");
}

function decodeState(raw: string): OAuthState | null {
  try {
    const parsed = JSON.parse(Buffer.from(raw, "base64url").toString("utf8")) as Partial<OAuthState>;
    if (
      typeof parsed.state !== "string" ||
      typeof parsed.verifier !== "string" ||
      typeof parsed.nonce !== "string" ||
      typeof parsed.next !== "string"
    ) {
      return null;
    }
    return { state: parsed.state, verifier: parsed.verifier, nonce: parsed.nonce, next: parsed.next };
  } catch {
    return null;
  }
}

/** Origin for Google's redirect_uri: the Host header (nginx passes the public host) and the cookie scheme. */
function requestOrigin(request: { headers: Record<string, unknown> }): string | null {
  const host = typeof request.headers["host"] === "string" ? request.headers["host"] : "";
  if (!HOST_RE.test(host)) return null;
  return `${config.cookieSecure ? "https" : "http"}://${host}`;
}

function redirectUriFor(request: { headers: Record<string, unknown> }): string | null {
  const configured = config.google.redirectUri;
  if (configured !== "") return configured;
  const origin = requestOrigin(request);
  return origin === null ? null : `${origin}/api/auth/google/callback`;
}

export async function authRoutes(app: FastifyInstance): Promise<void> {
  app.post("/auth/register", { schema: { body: RegisterBody } }, async (request, reply) => {
    const email = validateEmail(requireString(request.body, "email"));
    const name = requireString(request.body, "name").trim();
    if (name.length < 1 || name.length > 60) {
      throw new ApiError("validation_error", "Name must be 1 to 60 characters");
    }
    const password = requireString(request.body, "password");
    if (password.length < MIN_PASSWORD_LENGTH) {
      throw new ApiError("validation_error", `Password must be at least ${MIN_PASSWORD_LENGTH} characters`);
    }

    const key = rateKey(email, request.ip);
    if (await authRateLimiter.isLimited(key)) throw new ApiError("too_many_attempts");
    if (await findUserByEmail(email)) {
      await authRateLimiter.recordFailure(key);
      throw new ApiError("email_taken");
    }

    const user = await insertUser({
      id: newId(),
      email,
      name,
      passwordHash: hashPassword(password),
      createdAt: Date.now(),
    });
    // No session until the address is confirmed; the code is sent before the 201 so SMTP failures surface.
    // A failed send rolls the account back so the same address can register again once mail works.
    try {
      await sendVerificationCode(user, { requireCooldown: false });
    } catch (error) {
      await deleteUser(user.id).catch(() => undefined);
      throw error;
    }
    return reply.code(201).send({ user, verificationRequired: true });
  });

  app.post("/auth/login", { schema: { body: LoginBody } }, async (request, reply) => {
    const email = requireString(request.body, "email").trim().toLowerCase();
    const password = requireString(request.body, "password");
    if (email === "" || password === "") throw new ApiError("validation_error", "Email and password are required");

    const key = rateKey(email, request.ip);
    if (await authRateLimiter.isLimited(key)) throw new ApiError("too_many_attempts");
    const credential = await findCredentialByEmail(email);
    if (!credential || !verifyPassword(password, credential.passwordHash)) {
      await authRateLimiter.recordFailure(key);
      throw new ApiError("invalid_credentials");
    }
    // Unconfirmed accounts cannot sign in; the client shows the code form and can resend.
    if (credential.emailVerifiedAt === null) throw new ApiError("email_not_verified");
    await authRateLimiter.reset(key);

    const session = await createSession(credential.user.id, request.headers["user-agent"] ?? null);
    setSessionCookie(reply, session.token);
    return reply.send({ user: credential.user });
  });

  app.post("/auth/verify-email", { schema: { body: VerifyEmailBody } }, async (request, reply) => {
    const email = validateEmail(requireString(request.body, "email"));
    const code = requireString(request.body, "code").trim();
    if (!isVerificationCode(code)) throw new ApiError("verification_invalid");

    const key = rateKey(email, request.ip);
    if (await verificationRateLimiter.isLimited(key)) throw new ApiError("too_many_attempts");
    const result = await confirmEmail({ email, code });
    if (!result.ok) {
      await verificationRateLimiter.recordFailure(key);
      throw new ApiError(result.error);
    }
    await verificationRateLimiter.reset(key);

    const session = await createSession(result.user.id, request.headers["user-agent"] ?? null);
    setSessionCookie(reply, session.token);
    return reply.send({ user: result.user });
  });

  app.post("/auth/resend-verification", { schema: { body: ResendVerificationBody } }, async (request, reply) => {
    const email = validateEmail(requireString(request.body, "email"));
    const key = rateKey(email, request.ip);
    if (await verificationRateLimiter.isLimited(key)) throw new ApiError("too_many_attempts");
    await verificationRateLimiter.recordFailure(key);
    await requestVerificationResend(email);
    // Always 204: the response must not reveal whether the account exists or is already verified.
    return reply.code(204).send();
  });

  app.post("/auth/logout", async (request, reply) => {
    // Idempotent: revoke the session row if the cookie points at one and always clear the cookie,
    // even when the session is already gone or expired (otherwise the stale cookie would stay).
    const token = sessionToken(request);
    if (token !== null) await destroySession(token);
    clearSessionCookie(reply);
    return reply.code(204).send();
  });

  app.get("/auth/me", async (request, reply) => ({ user: await requireUser(request, reply) }));

  app.get("/auth/providers", async () => ({ google: googleConfig() !== null }));

  app.get("/auth/google/start", async (request, reply) => {
    const next = safeNextPath(typeof request.query === "object" && request.query !== null
      ? (request.query as Record<string, unknown>)["next"] as string | undefined
      : undefined);
    const google = googleConfig();
    const redirectUri = redirectUriFor(request);
    if (google === null || redirectUri === null) {
      return reply.redirect(`/login?error=oauth_unavailable&next=${encodeURIComponent(next)}`);
    }
    const state = createOAuthState(next);
    oauthStateCookie(reply, encodeState(state), Math.floor(OAUTH_STATE_TTL_MS / 1000));
    return reply.redirect(
      buildAuthUrl({ clientId: google.clientId, redirectUri, state: state.state, nonce: state.nonce, verifier: state.verifier }),
    );
  });

  app.get("/auth/google/callback", async (request, reply) => {
    const query = (typeof request.query === "object" && request.query !== null ? request.query : {}) as Record<
      string,
      unknown
    >;
    const rawState = parseCookie(request.headers.cookie, OAUTH_STATE_COOKIE);
    oauthStateCookie(reply, "", 0);
    const saved = rawState === null ? null : decodeState(rawState);
    const next = safeNextPath(saved?.next);
    const failRedirect = () =>
      reply.redirect(`/login?error=oauth_failed&next=${encodeURIComponent(next)}`);

    const google = googleConfig();
    const redirectUri = redirectUriFor(request);
    const code = typeof query["code"] === "string" ? query["code"] : "";
    const state = typeof query["state"] === "string" ? query["state"] : "";
    if (google === null || redirectUri === null || saved === null || code === "" || state === "") return failRedirect();
    const expected = Buffer.from(saved.state);
    const actual = Buffer.from(state);
    if (expected.length !== actual.length || !timingSafeEqual(expected, actual)) return failRedirect();
    if (typeof query["error"] === "string") return failRedirect();

    try {
      const tokens = await exchangeGoogleCode({
        code,
        clientId: google.clientId,
        clientSecret: google.clientSecret,
        redirectUri,
        verifier: saved.verifier,
      });
      if (tokens === null) return failRedirect();
      const claims = await verifyGoogleIdToken(tokens.idToken, { clientId: google.clientId, nonce: saved.nonce });
      if (claims === null) return failRedirect();
      const user = await signInWithGoogle(claims);
      const session = await createSession(user.id, request.headers["user-agent"] ?? null);
      setSessionCookie(reply, session.token);
      return reply.redirect(next);
    } catch (error) {
      request.log.error(error, "google oauth failed");
      return failRedirect();
    }
  });
}
