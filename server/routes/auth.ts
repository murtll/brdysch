import type { FastifyInstance } from "fastify";
import { MIN_PASSWORD_LENGTH, hashPassword, verifyPassword } from "../auth/password";
import {
  clearSessionCookie,
  createSession,
  destroySession,
  requireUser,
  sessionToken,
  setSessionCookie,
} from "../auth/session";
import { isVerificationCode } from "../auth/verification";
import { deleteUser, findCredentialByEmail, findUserByEmail, insertUser } from "../db/users";
import { ApiError, requireString } from "../lib/errors";
import { newId } from "../lib/ids";
import { authRateLimiter, createRateLimiter } from "../lib/rateLimit";
import { confirmEmail, requestVerificationResend, sendVerificationCode } from "../services/verification";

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
const verificationRateLimiter = createRateLimiter({ limit: 10, windowMs: 15 * 60 * 1000 });

export async function authRoutes(app: FastifyInstance): Promise<void> {
  app.post("/auth/register", async (request, reply) => {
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
    if (authRateLimiter.isLimited(key)) throw new ApiError("too_many_attempts");
    if (await findUserByEmail(email)) {
      authRateLimiter.recordFailure(key);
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

  app.post("/auth/login", async (request, reply) => {
    const email = requireString(request.body, "email").trim().toLowerCase();
    const password = requireString(request.body, "password");
    if (email === "" || password === "") throw new ApiError("validation_error", "Email and password are required");

    const key = rateKey(email, request.ip);
    if (authRateLimiter.isLimited(key)) throw new ApiError("too_many_attempts");
    const credential = await findCredentialByEmail(email);
    if (!credential || !verifyPassword(password, credential.passwordHash)) {
      authRateLimiter.recordFailure(key);
      throw new ApiError("invalid_credentials");
    }
    // Unconfirmed accounts cannot sign in; the client shows the code form and can resend.
    if (credential.emailVerifiedAt === null) throw new ApiError("email_not_verified");
    authRateLimiter.reset(key);

    const session = await createSession(credential.user.id, request.headers["user-agent"] ?? null);
    setSessionCookie(reply, session.token);
    return reply.send({ user: credential.user });
  });

  app.post("/auth/verify-email", async (request, reply) => {
    const email = validateEmail(requireString(request.body, "email"));
    const code = requireString(request.body, "code").trim();
    if (!isVerificationCode(code)) throw new ApiError("verification_invalid");

    const key = rateKey(email, request.ip);
    if (verificationRateLimiter.isLimited(key)) throw new ApiError("too_many_attempts");
    const result = await confirmEmail({ email, code });
    if (!result.ok) {
      verificationRateLimiter.recordFailure(key);
      throw new ApiError(result.error);
    }
    verificationRateLimiter.reset(key);

    const session = await createSession(result.user.id, request.headers["user-agent"] ?? null);
    setSessionCookie(reply, session.token);
    return reply.send({ user: result.user });
  });

  app.post("/auth/resend-verification", async (request, reply) => {
    const email = validateEmail(requireString(request.body, "email"));
    const key = rateKey(email, request.ip);
    if (verificationRateLimiter.isLimited(key)) throw new ApiError("too_many_attempts");
    verificationRateLimiter.recordFailure(key);
    await requestVerificationResend(email);
    // Always 204: the response must not reveal whether the account exists or is already verified.
    return reply.code(204).send();
  });

  app.post("/auth/logout", async (request, reply) => {
    await requireUser(request);
    const token = sessionToken(request);
    if (token !== null) await destroySession(token);
    clearSessionCookie(reply);
    return reply.code(204).send();
  });

  app.get("/auth/me", async (request) => ({ user: await requireUser(request) }));
}
