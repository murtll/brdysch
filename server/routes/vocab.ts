import { Type } from "@fastify/type-provider-typebox";
import type { FastifyInstance } from "fastify";
import { can } from "../../shared/permissions";
import { requireUser } from "../auth/session";
import { findBoardAccess, listBoardsForUser } from "../db/boards";
import { listMemberRows } from "../db/members";
import {
  addNotebookCard,
  createNotebookDeck,
  deleteNotebookCard,
  deleteNotebookDeck,
  getNotebookDeck,
  listBoardNotebook,
  updateNotebookCard,
  updateNotebookDeckSettings,
} from "../lib/cardsClient";
import { config } from "../lib/config";
import { ApiError } from "../lib/errors";
import { BoardParams, UserIdParams } from "./schemas";

const NotebookDeckParams = Type.Object({
  boardId: Type.String({ minLength: 1 }),
  deckId: Type.String({ minLength: 1 }),
});

const NotebookDeckCardParams = Type.Object({
  boardId: Type.String({ minLength: 1 }),
  deckId: Type.String({ minLength: 1 }),
  cardId: Type.String({ minLength: 1 }),
});

const CreateNotebookDeckBody = Type.Object({
  title: Type.String({ minLength: 1, maxLength: 120 }),
  language: Type.Optional(Type.String({ minLength: 2, maxLength: 20 })),
});

const AddCardBody = Type.Object({
  front: Type.String({ minLength: 1, maxLength: 500 }),
  back: Type.String({ minLength: 1, maxLength: 500 }),
  example: Type.Optional(Type.String({ maxLength: 1000 })),
});

const UpdateCardBody = Type.Object({
  front: Type.Optional(Type.String({ minLength: 1, maxLength: 500 })),
  back: Type.Optional(Type.String({ minLength: 1, maxLength: 500 })),
  example: Type.Optional(Type.String({ maxLength: 1000 })),
});

const UpdateDeckSettingsBody = Type.Object({
  title: Type.Optional(Type.String({ minLength: 1, maxLength: 120 })),
  language: Type.Optional(Type.String({ minLength: 2, maxLength: 20 })),
  recipientMode: Type.Optional(Type.Union([Type.Literal("all_students"), Type.Literal("custom")])),
  selectedUserIds: Type.Optional(Type.Array(Type.String({ minLength: 1 }), { maxItems: 500 })),
});

async function requireBoardMembership(boardId: string, userId: string) {
  const access = await findBoardAccess(boardId, userId);
  if (!access) throw new ApiError("not_found");
  if (!can(access.role, "board:read") || access.role === null) throw new ApiError("forbidden");
  return { board: access.board, role: access.role };
}

export async function vocabRoutes(app: FastifyInstance): Promise<void> {
  app.get("/boards/:boardId/notebook", { schema: { params: BoardParams } }, async (request, reply) => {
    const user = await requireUser(request, reply);
    const { boardId } = request.params as { boardId: string };
    const { board, role } = await requireBoardMembership(boardId, user.id);
    const members = await listMemberRows(boardId);
    return listBoardNotebook({
      boardId,
      userId: user.id,
      role,
      boardTitle: board.title,
      members: members.map((m) => ({ userId: m.userId, role: m.role })),
    });
  });

  app.post(
    "/boards/:boardId/notebook/decks",
    { schema: { params: BoardParams, body: CreateNotebookDeckBody } },
    async (request, reply) => {
      const user = await requireUser(request, reply);
      const { boardId } = request.params as { boardId: string };
      const { board, role } = await requireBoardMembership(boardId, user.id);
      const members = await listMemberRows(boardId);
      const body = request.body as { title: string; language?: string };
      const created = await createNotebookDeck({
        boardId,
        userId: user.id,
        role,
        title: body.title,
        boardTitle: board.title,
        language: body.language,
        members: members.map((m) => ({ userId: m.userId, role: m.role })),
      });
      return reply.code(201).send(created);
    },
  );

  app.get("/boards/:boardId/notebook/decks/:deckId", { schema: { params: NotebookDeckParams } }, async (request, reply) => {
    const user = await requireUser(request, reply);
    const { boardId, deckId } = request.params as { boardId: string; deckId: string };
    const { role } = await requireBoardMembership(boardId, user.id);
    const members = await listMemberRows(boardId);
    return getNotebookDeck({
      boardId,
      deckId,
      userId: user.id,
      role,
      members: members.map((m) => ({ userId: m.userId, role: m.role })),
    });
  });

  app.post(
    "/boards/:boardId/notebook/decks/:deckId/cards",
    { schema: { params: NotebookDeckParams, body: AddCardBody } },
    async (request, reply) => {
      const user = await requireUser(request, reply);
      const { boardId, deckId } = request.params as { boardId: string; deckId: string };
      const { role } = await requireBoardMembership(boardId, user.id);
      const body = request.body as { front: string; back: string; example?: string };
      const created = await addNotebookCard({ boardId, deckId, userId: user.id, role, ...body });
      return reply.code(201).send(created);
    },
  );

  app.patch(
    "/boards/:boardId/notebook/decks/:deckId/cards/:cardId",
    { schema: { params: NotebookDeckCardParams, body: UpdateCardBody } },
    async (request, reply) => {
      const user = await requireUser(request, reply);
      const { boardId, deckId, cardId } = request.params as { boardId: string; deckId: string; cardId: string };
      const { role } = await requireBoardMembership(boardId, user.id);
      const body = request.body as { front?: string; back?: string; example?: string };
      return updateNotebookCard({ boardId, deckId, cardId, userId: user.id, role, ...body });
    },
  );

  app.delete(
    "/boards/:boardId/notebook/decks/:deckId/cards/:cardId",
    { schema: { params: NotebookDeckCardParams } },
    async (request, reply) => {
      const user = await requireUser(request, reply);
      const { boardId, deckId, cardId } = request.params as { boardId: string; deckId: string; cardId: string };
      const { role } = await requireBoardMembership(boardId, user.id);
      await deleteNotebookCard({ boardId, deckId, cardId, userId: user.id, role });
      return reply.code(204).send();
    },
  );

  app.patch(
    "/boards/:boardId/notebook/decks/:deckId/settings",
    { schema: { params: NotebookDeckParams, body: UpdateDeckSettingsBody } },
    async (request, reply) => {
      const user = await requireUser(request, reply);
      const { boardId, deckId } = request.params as { boardId: string; deckId: string };
      const { board, role } = await requireBoardMembership(boardId, user.id);
      const members = await listMemberRows(boardId);
      const body = request.body as {
        title?: string;
        language?: string;
        recipientMode?: "all_students" | "custom";
        selectedUserIds?: string[];
      };
      return updateNotebookDeckSettings({
        boardId,
        deckId,
        userId: user.id,
        role,
        boardTitle: board.title,
        ...body,
        members: members.map((m) => ({ userId: m.userId, role: m.role })),
      });
    },
  );

  app.delete(
    "/boards/:boardId/notebook/decks/:deckId",
    { schema: { params: NotebookDeckParams } },
    async (request, reply) => {
      const user = await requireUser(request, reply);
      const { boardId, deckId } = request.params as { boardId: string; deckId: string };
      const { role } = await requireBoardMembership(boardId, user.id);
      await deleteNotebookDeck({ boardId, deckId, userId: user.id, role });
      return reply.code(204).send();
    },
  );
}

export async function internalBoardRoutes(app: FastifyInstance): Promise<void> {
  app.get("/internal/users/:userId/boards", { schema: { params: UserIdParams } }, async (request) => {
    const expected = config.internalServiceToken;
    if (expected !== "" && request.headers["x-internal-token"] !== expected) {
      throw new ApiError("forbidden");
    }
    const { userId } = request.params as { userId: string };
    return { boards: await listBoardsForUser(userId) };
  });
}
