import type { FastifyInstance } from "fastify";
import { can, isInvitableRole } from "../../shared/permissions";
import { requireUser } from "../auth/session";
import { findBoard } from "../db/boards";
import { listMembers } from "../db/members";
import { ApiError, requireString } from "../lib/errors";
import { notifyAccessRevoked, notifyRoleChanged } from "../realtime/io";
import { getRole } from "../services/boards";
import { addMemberByEmail, changeMemberRole, removeMember } from "../services/members";
import { AddMemberBody, BoardMemberParams, BoardParams, ChangeRoleBody } from "./schemas";

function requireInviteRole(body: unknown): "teacher" | "student" {
  const role = requireString(body, "role");
  if (!isInvitableRole(role)) throw new ApiError("validation_error", "role must be teacher or student");
  return role;
}

export async function memberRoutes(app: FastifyInstance): Promise<void> {
  app.get("/boards/:boardId/members", { schema: { params: BoardParams } }, async (request, reply) => {
    const user = await requireUser(request, reply);
    const { boardId } = request.params as { boardId: string };
    if (!(await findBoard(boardId))) throw new ApiError("not_found");
    if (!can(await getRole(boardId, user.id), "board:read")) throw new ApiError("forbidden");
    return { members: await listMembers(boardId) };
  });

  app.post("/boards/:boardId/members", { schema: { params: BoardParams, body: AddMemberBody } }, async (request, reply) => {
    const user = await requireUser(request, reply);
    const { boardId } = request.params as { boardId: string };
    const role = requireInviteRole(request.body);
    const result = await addMemberByEmail(user.id, boardId, requireString(request.body, "email"), role);
    if (!result.ok) throw new ApiError(result.error);
    void notifyRoleChanged(boardId, result.member.userId, result.member.role);
    return reply.code(201).send({ member: result.member });
  });

  app.patch("/boards/:boardId/members/:userId", { schema: { params: BoardMemberParams, body: ChangeRoleBody } }, async (request, reply) => {
    const user = await requireUser(request, reply);
    const { boardId, userId } = request.params as { boardId: string; userId: string };
    const result = await changeMemberRole(user.id, boardId, userId, requireInviteRole(request.body));
    if (!result.ok) throw new ApiError(result.error);
    void notifyRoleChanged(boardId, userId, result.member.role);
    return { member: result.member };
  });

  app.delete("/boards/:boardId/members/:userId", { schema: { params: BoardMemberParams } }, async (request, reply) => {
    const user = await requireUser(request, reply);
    const { boardId, userId } = request.params as { boardId: string; userId: string };
    const result = await removeMember(user.id, boardId, userId);
    if (!result.ok) throw new ApiError(result.error);
    void notifyAccessRevoked(boardId, userId);
    return reply.code(204).send();
  });
}
