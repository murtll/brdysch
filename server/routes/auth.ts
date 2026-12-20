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
import { findCredentialByEmail, findUserByEmail, insertUser } from "../db/users";
import { ApiError, requireString } from "../lib/errors";
import { newId } from "../lib/ids";
import { authRateLimiter } from "../lib/rateLimit";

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
    const session = await createSession(user.id, request.headers["user-agent"] ?? null);
    setSessionCookie(reply, session.token);
    return reply.code(201).send({ user });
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
    authRateLimiter.reset(key);

    const session = await createSession(credential.user.id, request.headers["user-agent"] ?? null);
    setSessionCookie(reply, session.token);
    return reply.send({ user: credential.user });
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
