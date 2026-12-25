import type { FastifyInstance } from "fastify";
import type { Element } from "../../shared/types";
import { requireUser } from "../auth/session";
import { ApiError, requireString } from "../lib/errors";
import { notifyAccessRevoked, notifyBoardBackground, notifyBoardRenamed, notifyElementsCreated } from "../realtime/io";
import { createBoard, deleteBoard, duplicateBoard, getBoardSnapshot, listBoards, renameBoard, setBoardBackground, suggestCopyTitle } from "../services/boards";
import { createElementsAsUser, listElementsForUser } from "../services/elements";
import { listInvites } from "../services/invites";
import { listMembers } from "../services/members";
import { BoardBackgroundBody, BoardParams, CreateBoardBody, DuplicateBoardBody, ElementsBatchBody } from "./schemas";

export async function boardRoutes(app: FastifyInstance): Promise<void> {
  app.get("/boards", async (request, reply) => ({ boards: await listBoards((await requireUser(request, reply)).id) }));

  app.post("/boards", { schema: { body: CreateBoardBody } }, async (request, reply) => {
    const user = await requireUser(request, reply);
    const board = await createBoard(user.id, requireString(request.body, "title"));
    return reply.code(201).send({ board });
  });

  app.get("/boards/:boardId", { schema: { params: BoardParams } }, async (request, reply) => {
    const user = await requireUser(request, reply);
    const { boardId } = request.params as { boardId: string };
    const snapshot = await getBoardSnapshot({ userId: user.id, boardId });
    if (!snapshot.ok) throw new ApiError(snapshot.error);
    const invites = snapshot.role === "teacher" ? await listInvites(user.id, boardId) : null;
    return {
      board: snapshot.board,
      role: snapshot.role,
      members: snapshot.members,
      ...(invites?.ok ? { invites: invites.invites } : {}),
    };
  });

  app.patch("/boards/:boardId", { schema: { params: BoardParams, body: CreateBoardBody } }, async (request, reply) => {
    const user = await requireUser(request, reply);
    const { boardId } = request.params as { boardId: string };
    const result = await renameBoard(user.id, boardId, requireString(request.body, "title"));
    if (!result.ok) throw new ApiError(result.error);
    notifyBoardRenamed(boardId, result.board.title, result.board.rev);
    return { board: result.board };
  });

  app.patch(
    "/boards/:boardId/background",
    { schema: { params: BoardParams, body: BoardBackgroundBody } },
    async (request, reply) => {
      const user = await requireUser(request, reply);
      const { boardId } = request.params as { boardId: string };
      const result = await setBoardBackground(user.id, boardId, request.body);
      if (!result.ok) throw new ApiError(result.error);
      notifyBoardBackground(boardId, result.board);
      return { board: result.board };
    },
  );

  app.get("/boards/:boardId/copy-title", { schema: { params: BoardParams } }, async (request, reply) => {
    const user = await requireUser(request, reply);
    const { boardId } = request.params as { boardId: string };
    const result = await suggestCopyTitle(user.id, boardId);
    if (!result.ok) throw new ApiError(result.error);
    return { title: result.title };
  });

  app.post("/boards/:boardId/duplicate", { schema: { params: BoardParams, body: DuplicateBoardBody } }, async (request, reply) => {
    const user = await requireUser(request, reply);
    const { boardId } = request.params as { boardId: string };
    const body = request.body as { title?: unknown } | null;
    const title = typeof body?.title === "string" ? body.title : undefined;
    const result = await duplicateBoard(user.id, boardId, title);
    if (!result.ok) throw new ApiError(result.error);
    return reply.code(201).send({ board: result.board });
  });

  app.delete("/boards/:boardId", { schema: { params: BoardParams } }, async (request, reply) => {
    const user = await requireUser(request, reply);
    const { boardId } = request.params as { boardId: string };
    const members = await listMembers(boardId);
    const result = await deleteBoard(user.id, boardId);
    if (!result.ok) throw new ApiError(result.error);
    for (const member of members) {
      if (member.userId !== user.id) void notifyAccessRevoked(boardId, member.userId);
    }
    return reply.code(204).send();
  });

  app.get("/boards/:boardId/elements", { schema: { params: BoardParams } }, async (request, reply) => {
    const user = await requireUser(request, reply);
    const { boardId } = request.params as { boardId: string };
    const result = await listElementsForUser(user.id, boardId);
    if (!result.ok) throw new ApiError(result.error);
    return { rev: result.rev, elements: result.elements };
  });

  app.post("/boards/:boardId/elements/batch", { schema: { params: BoardParams, body: ElementsBatchBody } }, async (request, reply) => {
    const user = await requireUser(request, reply);
    const { boardId } = request.params as { boardId: string };
    const body = request.body as { elements?: unknown } | null;
    if (!Array.isArray(body?.elements) || body.elements.length === 0) {
      throw new ApiError("validation_error", "elements must be a non-empty array");
    }
    const result = await createElementsAsUser({
      userId: user.id,
      boardId,
      elements: body.elements as Element[],
    });
    if (!result.ok) throw new ApiError(result.error);
    notifyElementsCreated(boardId, result.elements, result.rev);
    return reply.code(201).send({ rev: result.rev, elements: result.elements });
  });
}
