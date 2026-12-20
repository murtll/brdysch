import { createHash, randomBytes } from "node:crypto";
import type { FastifyReply, FastifyRequest } from "fastify";
import type { UserPublic } from "../../shared/types";
import { deleteExpiredSessions, deleteSession, extendSession, findSession, insertSession } from "../db/sessions";
import { findUserById } from "../db/users";
import { config, SESSION_RENEW_THRESHOLD_MS, sessionTtlMs } from "../lib/config";
import { ApiError } from "../lib/errors";

export const SESSION_COOKIE = "sid";

export function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

export function parseCookie(header: string | undefined, name: string): string | null {
  if (!header) return null;
  for (const part of header.split(";")) {
    const separator = part.indexOf("=");
    if (separator < 0) continue;
    if (part.slice(0, separator).trim() !== name) continue;
    const value = part.slice(separator + 1).trim();
    return value.startsWith('"') && value.endsWith('"') ? value.slice(1, -1) : value;
  }
  return null;
}

/** Opaque 32-byte token in the client cookie; only its sha256 is stored (D14). */
export async function createSession(
  userId: string,
  userAgent: string | null,
): Promise<{ token: string; expiresAt: number }> {
  const token = randomBytes(32).toString("base64url");
  const now = Date.now();
  const expiresAt = now + sessionTtlMs;
  await insertSession({ tokenHash: hashToken(token), userId, createdAt: now, expiresAt, userAgent });
  return { token, expiresAt };
}

export async function resolveSession(token: string): Promise<UserPublic | null> {
  const tokenHash = hashToken(token);
  const record = await findSession(tokenHash);
  if (!record) return null;
  const now = Date.now();
  if (record.expiresAt <= now) {
    await deleteSession(tokenHash);
    return null;
  }
  if (record.expiresAt - now < SESSION_RENEW_THRESHOLD_MS) await extendSession(tokenHash, now + sessionTtlMs);
  return findUserById(record.userId);
}

export async function destroySession(token: string): Promise<void> {
  await deleteSession(hashToken(token));
}

const SESSION_SWEEP_INTERVAL_MS = 6 * 60 * 60 * 1000;

/** Expired rows are already unusable on read; this just stops them accumulating. Runs unref'd, so it never holds the process open. */
export function startSessionSweeper(): void {
  void deleteExpiredSessions().catch(() => undefined);
  setInterval(() => void deleteExpiredSessions().catch(() => undefined), SESSION_SWEEP_INTERVAL_MS).unref();
}

export function setSessionCookie(reply: FastifyReply, token: string): void {
  reply.setCookie(SESSION_COOKIE, token, {
    httpOnly: true,
    sameSite: "lax",
    secure: config.cookieSecure,
    path: "/",
    maxAge: config.sessionTtlDays * 24 * 60 * 60,
  });
}

export function clearSessionCookie(reply: FastifyReply): void {
  // Same attributes as setSessionCookie so the deletion matches the cookie in every browser.
  reply.clearCookie(SESSION_COOKIE, {
    httpOnly: true,
    sameSite: "lax",
    secure: config.cookieSecure,
    path: "/",
  });
}

/** Handshake-friendly entry point: raw `Cookie` header in, user out (§4.1). */
export async function userFromRequestCookie(cookieHeader?: string): Promise<UserPublic | null> {
  const token = parseCookie(cookieHeader, SESSION_COOKIE);
  return token === null ? null : resolveSession(token);
}

export function sessionToken(request: FastifyRequest): string | null {
  return request.cookies[SESSION_COOKIE] ?? parseCookie(request.headers.cookie, SESSION_COOKIE);
}

export async function currentUser(request: FastifyRequest): Promise<UserPublic | null> {
  const token = sessionToken(request);
  return token === null ? null : resolveSession(token);
}

export async function requireUser(request: FastifyRequest): Promise<UserPublic> {
  const user = await currentUser(request);
  if (!user) throw new ApiError("unauthenticated");
  return user;
}
