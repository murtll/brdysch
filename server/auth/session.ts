import type { FastifyReply, FastifyRequest } from "fastify";
import type { SidebarPosition, UserPublic } from "../../shared/types";
import { getSidebarPosition } from "../db/userPreferences";
import { ApiError } from "../lib/errors";
import { resolveIdSession, type IdUser } from "./idClient";

export function toPublicUser(idUser: IdUser, sidebarPosition: SidebarPosition): UserPublic {
  return {
    id: idUser.id,
    email: idUser.email,
    name: idUser.name,
    avatarUrl: idUser.avatarUrl,
    sidebarPosition,
    theme: idUser.theme,
    createdAt: idUser.createdAt,
  };
}

export async function userFromRequestCookie(cookieHeader?: string): Promise<UserPublic | null> {
  const resolved = await resolveIdSession(cookieHeader);
  if (!resolved) return null;
  const sidebarPosition = await getSidebarPosition(resolved.user.id);
  return toPublicUser(resolved.user, sidebarPosition);
}

export async function requireUser(request: FastifyRequest, reply?: FastifyReply): Promise<UserPublic> {
  const resolved = await resolveIdSession(request.headers.cookie);
  if (!resolved) throw new ApiError("unauthenticated");
  if (resolved.setCookie && reply) {
    reply.header("set-cookie", resolved.setCookie);
  }
  const sidebarPosition = await getSidebarPosition(resolved.user.id);
  return toPublicUser(resolved.user, sidebarPosition);
}
