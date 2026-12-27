import type { FastifyInstance, FastifyRequest } from "fastify";
import { isInvitableRole } from "../../shared/permissions";
import { requireUser } from "../auth/session";
import { ApiError, optionalNumber, optionalString, requireString } from "../lib/errors";
import { acceptInvite, createInvite, listInvites, previewInvite, revokeInvite } from "../services/invites";
import { BoardInviteParams, BoardParams, CreateInviteBody, TokenParams } from "./schemas";

function absoluteUrl(request: FastifyRequest, path: string): string {
  const host = (request.headers["x-forwarded-host"] as string | undefined) ?? request.headers.host;
  if (!host) return path;
  const proto = (request.headers["x-forwarded-proto"] as string | undefined) ?? request.protocol;
  return `${proto}://${host}${path}`;
}

export async function inviteRoutes(app: FastifyInstance): Promise<void> {
  app.post("/boards/:boardId/invites", { schema: { params: BoardParams, body: CreateInviteBody } }, async (request, reply) => {
    const user = await requireUser(request, reply);
    const { boardId } = request.params as { boardId: string };
    const role = requireString(request.body, "role");
    if (!isInvitableRole(role)) throw new ApiError("validation_error", "role must be teacher or student");
    const result = await createInvite(user.id, boardId, {
      role,
      email: optionalString(request.body, "email"),
      expiresInHours: optionalNumber(request.body, "expiresInHours"),
    });
    if (!result.ok) throw new ApiError(result.error);
    return reply.code(201).send({
      invite: result.invite,
      token: result.token,
      url: absoluteUrl(request, result.url),
    });
  });

  app.get("/boards/:boardId/invites", { schema: { params: BoardParams } }, async (request, reply) => {
    const user = await requireUser(request, reply);
    const { boardId } = request.params as { boardId: string };
    const result = await listInvites(user.id, boardId);
    if (!result.ok) throw new ApiError(result.error);
    return {
      invites: result.invites.map((invite) =>
        invite.url ? { ...invite, url: absoluteUrl(request, invite.url) } : invite,
      ),
    };
  });

  app.delete("/boards/:boardId/invites/:inviteId", { schema: { params: BoardInviteParams } }, async (request, reply) => {
    const user = await requireUser(request, reply);
    const { boardId, inviteId } = request.params as { boardId: string; inviteId: string };
    const result = await revokeInvite(user.id, boardId, inviteId);
    if (!result.ok) throw new ApiError(result.error);
    return reply.code(204).send();
  });

  app.get("/invites/:token", { schema: { params: TokenParams } }, async (request, reply) => {
    const { token } = request.params as { token: string };
    const result = await previewInvite(token);
    if (!result.ok) throw new ApiError(result.error);
    return { preview: result.preview };
  });

  app.post("/invites/:token/accept", { schema: { params: TokenParams } }, async (request, reply) => {
    const user = await requireUser(request, reply);
    const { token } = request.params as { token: string };
    const result = await acceptInvite(user.id, token);
    if (!result.ok) throw new ApiError(result.error);
    return { board: result.board, role: result.role };
  });
}
