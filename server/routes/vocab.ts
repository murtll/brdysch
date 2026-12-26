import { Type } from "@fastify/type-provider-typebox";
import type { FastifyInstance } from "fastify";
import { can } from "../../shared/permissions";
import { requireUser } from "../auth/session";
import { listBoardsForUser } from "../db/boards";
import { findBoardElementAccess } from "../db/elements";
import { listMemberRows } from "../db/members";
import {
  addCardsBoardDeckCard,
  deleteCardsBoardDeckCard,
  ensureCardsBoardDeck,
  updateCardsBoardDeckCard,
  updateCardsBoardDeckSettings,
} from "../lib/cardsClient";
import { config } from "../lib/config";
import { ApiError } from "../lib/errors";
import { bumpVocabSyncRev } from "../services/elements";
import { BoardWidgetParams, UserIdParams } from "./schemas";

const BoardWidgetCardParams = Type.Object({
  boardId: Type.String({ minLength: 1 }),
  elementId: Type.String({ minLength: 1 }),
  cardId: Type.String({ minLength: 1 }),
});

const AddVocabCardBody = Type.Object({
  front: Type.String({ minLength: 1, maxLength: 500 }),
  back: Type.String({ minLength: 1, maxLength: 500 }),
  example: Type.Optional(Type.String({ maxLength: 1000 })),
});

const UpdateVocabCardBody = Type.Object({
  front: Type.Optional(Type.String({ minLength: 1, maxLength: 500 })),
  back: Type.Optional(Type.String({ minLength: 1, maxLength: 500 })),
  example: Type.Optional(Type.String({ maxLength: 1000 })),
});

const UpdateVocabSettingsBody = Type.Object({
  title: Type.Optional(Type.String({ minLength: 1, maxLength: 120 })),
  language: Type.Optional(Type.String({ minLength: 2, maxLength: 20 })),
  recipientMode: Type.Optional(Type.Union([Type.Literal("all_students"), Type.Literal("custom")])),
  selectedUserIds: Type.Optional(Type.Array(Type.String({ minLength: 1 }), { maxItems: 500 })),
});

async function requireVocabContext(boardId: string, elementId: string, userId: string, requireManage: boolean) {
  const access = await findBoardElementAccess({ boardId, elementId, userId });
  if (!access) throw new ApiError("not_found");
  if (!can(access.role, "board:read")) throw new ApiError("forbidden");
  if (requireManage && !can(access.role, "widget:control")) throw new ApiError("forbidden");
  const el = access.element;
  if (!el || el.deleted || el.kind !== "vocab") throw new ApiError("not_found");
  return { board: access.board, role: access.role!, element: el };
}

export async function vocabRoutes(app: FastifyInstance): Promise<void> {
  app.get(
    "/boards/:boardId/widgets/:elementId/vocab",
    { schema: { params: BoardWidgetParams } },
    async (request, reply) => {
      const user = await requireUser(request, reply);
      const { boardId, elementId } = request.params as { boardId: string; elementId: string };
      const { board, role, element } = await requireVocabContext(boardId, elementId, user.id, false);
      const members = await listMemberRows(boardId);
      const payload = await ensureCardsBoardDeck({
        boardId,
        widgetElementId: elementId,
        title: element.data.title || "Vocabulary",
        boardTitle: board.title,
        createdBy: element.createdBy,
        members: members.map((m) => ({ userId: m.userId, role: m.role })),
      });
      return { ...payload, canManage: can(role, "widget:control") };
    },
  );

  app.post(
    "/boards/:boardId/widgets/:elementId/vocab/cards",
    { schema: { params: BoardWidgetParams, body: AddVocabCardBody } },
    async (request, reply) => {
      const user = await requireUser(request, reply);
      const { boardId, elementId } = request.params as { boardId: string; elementId: string };
      const { board, element } = await requireVocabContext(boardId, elementId, user.id, true);
      const members = await listMemberRows(boardId);
      await ensureCardsBoardDeck({
        boardId,
        widgetElementId: elementId,
        title: element.data.title || "Vocabulary",
        boardTitle: board.title,
        createdBy: element.createdBy,
        members: members.map((m) => ({ userId: m.userId, role: m.role })),
      });
      const body = request.body as { front: string; back: string; example?: string };
      const created = await addCardsBoardDeckCard({
        boardId,
        widgetElementId: elementId,
        actorId: user.id,
        ...body,
      });
      await bumpVocabSyncRev(boardId, elementId);
      return reply.code(201).send(created);
    },
  );

  app.patch(
    "/boards/:boardId/widgets/:elementId/vocab/cards/:cardId",
    { schema: { params: BoardWidgetCardParams, body: UpdateVocabCardBody } },
    async (request, reply) => {
      const user = await requireUser(request, reply);
      const { boardId, elementId, cardId } = request.params as {
        boardId: string;
        elementId: string;
        cardId: string;
      };
      await requireVocabContext(boardId, elementId, user.id, true);
      const body = request.body as { front?: string; back?: string; example?: string };
      const updated = await updateCardsBoardDeckCard({ boardId, widgetElementId: elementId, cardId, ...body });
      await bumpVocabSyncRev(boardId, elementId);
      return updated;
    },
  );

  app.delete(
    "/boards/:boardId/widgets/:elementId/vocab/cards/:cardId",
    { schema: { params: BoardWidgetCardParams } },
    async (request, reply) => {
      const user = await requireUser(request, reply);
      const { boardId, elementId, cardId } = request.params as {
        boardId: string;
        elementId: string;
        cardId: string;
      };
      await requireVocabContext(boardId, elementId, user.id, true);
      await deleteCardsBoardDeckCard({ boardId, widgetElementId: elementId, cardId });
      await bumpVocabSyncRev(boardId, elementId);
      return reply.code(204).send();
    },
  );

  app.patch(
    "/boards/:boardId/widgets/:elementId/vocab/settings",
    { schema: { params: BoardWidgetParams, body: UpdateVocabSettingsBody } },
    async (request, reply) => {
      const user = await requireUser(request, reply);
      const { boardId, elementId } = request.params as { boardId: string; elementId: string };
      const { board, element } = await requireVocabContext(boardId, elementId, user.id, true);
      const members = await listMemberRows(boardId);
      await ensureCardsBoardDeck({
        boardId,
        widgetElementId: elementId,
        title: element.data.title || "Vocabulary",
        boardTitle: board.title,
        createdBy: element.createdBy,
        members: members.map((m) => ({ userId: m.userId, role: m.role })),
      });
      const body = request.body as {
        title?: string;
        language?: string;
        recipientMode?: "all_students" | "custom";
        selectedUserIds?: string[];
      };
      const updated = await updateCardsBoardDeckSettings({
        boardId,
        widgetElementId: elementId,
        ...body,
        members: members.map((m) => ({ userId: m.userId, role: m.role })),
      });
      await bumpVocabSyncRev(boardId, elementId, body.title);
      return { ...updated, canManage: true };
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
