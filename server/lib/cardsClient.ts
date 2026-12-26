import type { Role } from "../../shared/types";
import { listMemberRows } from "../db/members";
import { config } from "./config";
import { ApiError } from "./errors";

export interface BoardMemberSyncInput {
  userId: string;
  role: Role;
}

export interface VocabDeckPayload {
  deck: {
    id: string;
    title: string;
    language?: string;
    recipientMode: "all_students" | "custom";
    cardCount: number;
    updatedAt: number;
  };
  cards: Array<{
    id: string;
    deckId: string;
    front: string;
    back: string;
    example: string;
    createdBy: string;
    position: number;
    createdAt: number;
    updatedAt: number;
  }>;
  recipients: Array<{
    userId: string;
    name: string;
    email: string;
    avatarUrl: string | null;
    boardRole: Role;
    source: "auto_student" | "manual";
    included: boolean;
  }>;
}

function internalHeaders(json = true): Record<string, string> {
  const headers: Record<string, string> = {};
  if (json) headers["Content-Type"] = "application/json";
  if (config.internalServiceToken !== "") headers["x-internal-token"] = config.internalServiceToken;
  return headers;
}

function requireCardsUrl(): string {
  if (config.cardsServiceUrl === "") {
    throw new ApiError("internal_error", "Vocabulary app service is not configured (CARDS_SERVICE_URL)");
  }
  return config.cardsServiceUrl;
}

export async function ensureCardsBoardDeck(input: {
  boardId: string;
  widgetElementId: string;
  title: string;
  boardTitle?: string;
  createdBy: string;
  members: BoardMemberSyncInput[];
}): Promise<VocabDeckPayload> {
  const base = requireCardsUrl();
  const res = await fetch(`${base}/internal/board-decks/ensure`, {
    method: "POST",
    headers: internalHeaders(),
    body: JSON.stringify(input),
  });
  if (!res.ok) throw new ApiError("internal_error", `Cards service failed (${res.status})`);
  return (await res.json()) as VocabDeckPayload;
}

export async function updateCardsBoardDeckSettings(input: {
  boardId: string;
  widgetElementId: string;
  title?: string;
  boardTitle?: string;
  language?: string;
  recipientMode?: "all_students" | "custom";
  selectedUserIds?: string[];
  members: BoardMemberSyncInput[];
}): Promise<VocabDeckPayload> {
  const base = requireCardsUrl();
  const { boardId, widgetElementId, ...body } = input;
  const res = await fetch(
    `${base}/internal/board-decks/${encodeURIComponent(boardId)}/${encodeURIComponent(widgetElementId)}/settings`,
    {
      method: "PATCH",
      headers: internalHeaders(),
      body: JSON.stringify(body),
    },
  );
  if (!res.ok) throw new ApiError("internal_error", `Cards service failed (${res.status})`);
  return (await res.json()) as VocabDeckPayload;
}

export async function addCardsBoardDeckCard(input: {
  boardId: string;
  widgetElementId: string;
  actorId: string;
  front: string;
  back: string;
  example?: string;
}): Promise<{ card: VocabDeckPayload["cards"][number] }> {
  const base = requireCardsUrl();
  const { boardId, widgetElementId, ...body } = input;
  const res = await fetch(
    `${base}/internal/board-decks/${encodeURIComponent(boardId)}/${encodeURIComponent(widgetElementId)}/cards`,
    {
      method: "POST",
      headers: internalHeaders(),
      body: JSON.stringify(body),
    },
  );
  if (!res.ok) throw new ApiError("internal_error", `Cards service failed (${res.status})`);
  return (await res.json()) as { card: VocabDeckPayload["cards"][number] };
}

export async function updateCardsBoardDeckCard(input: {
  boardId: string;
  widgetElementId: string;
  cardId: string;
  front?: string;
  back?: string;
  example?: string;
}): Promise<{ card: VocabDeckPayload["cards"][number] }> {
  const base = requireCardsUrl();
  const { boardId, widgetElementId, cardId, ...body } = input;
  const res = await fetch(
    `${base}/internal/board-decks/${encodeURIComponent(boardId)}/${encodeURIComponent(widgetElementId)}/cards/${encodeURIComponent(cardId)}`,
    {
      method: "PATCH",
      headers: internalHeaders(),
      body: JSON.stringify(body),
    },
  );
  if (res.status === 404) throw new ApiError("not_found");
  if (!res.ok) throw new ApiError("internal_error", `Cards service failed (${res.status})`);
  return (await res.json()) as { card: VocabDeckPayload["cards"][number] };
}

export async function deleteCardsBoardDeckCard(input: {
  boardId: string;
  widgetElementId: string;
  cardId: string;
}): Promise<void> {
  const base = requireCardsUrl();
  const res = await fetch(
    `${base}/internal/board-decks/${encodeURIComponent(input.boardId)}/${encodeURIComponent(input.widgetElementId)}/cards/${encodeURIComponent(input.cardId)}`,
    {
      method: "DELETE",
      headers: internalHeaders(false),
    },
  );
  if (res.status === 404) throw new ApiError("not_found");
  if (!res.ok) throw new ApiError("internal_error", `Cards service failed (${res.status})`);
}

export async function syncBoardMembersToCards(boardId: string): Promise<void> {
  if (config.cardsServiceUrl === "") return;
  try {
    const rows = await listMemberRows(boardId);
    const members = rows.map((r) => ({ userId: r.userId, role: r.role }));
    await fetch(`${config.cardsServiceUrl}/internal/boards/${encodeURIComponent(boardId)}/members/sync`, {
      method: "POST",
      headers: internalHeaders(),
      body: JSON.stringify({ members }),
      signal: AbortSignal.timeout(3000),
    });
  } catch {
    // Best-effort; brdysch-cards also reconciles via /internal/users/:userId/boards pull fallback.
  }
}

export async function notifyCardsBoardDeleted(boardId: string): Promise<void> {
  if (config.cardsServiceUrl === "") return;
  try {
    await fetch(`${config.cardsServiceUrl}/internal/boards/${encodeURIComponent(boardId)}/deleted`, {
      method: "POST",
      headers: internalHeaders(false),
      signal: AbortSignal.timeout(3000),
    });
  } catch {
    // Best-effort
  }
}

export async function notifyCardsWidgetDeleted(boardId: string, widgetElementId: string): Promise<void> {
  if (config.cardsServiceUrl === "") return;
  try {
    await fetch(
      `${config.cardsServiceUrl}/internal/boards/${encodeURIComponent(boardId)}/widgets/${encodeURIComponent(widgetElementId)}/deleted`,
      {
        method: "POST",
        headers: internalHeaders(false),
        signal: AbortSignal.timeout(3000),
      },
    );
  } catch {
    // Best-effort
  }
}

export async function syncVocabTitleToCards(
  boardId: string,
  widgetElementId: string,
  title: string,
  boardTitle?: string,
): Promise<void> {
  if (config.cardsServiceUrl === "") return;
  try {
    await fetch(
      `${config.cardsServiceUrl}/internal/board-decks/${encodeURIComponent(boardId)}/${encodeURIComponent(widgetElementId)}/meta`,
      {
        method: "PATCH",
        headers: internalHeaders(),
        body: JSON.stringify({ title, ...(boardTitle !== undefined ? { boardTitle } : {}) }),
        signal: AbortSignal.timeout(3000),
      },
    );
  } catch {
    // Best-effort
  }
}

export async function syncBoardTitleToCards(boardId: string, boardTitle: string): Promise<void> {
  if (config.cardsServiceUrl === "") return;
  try {
    await fetch(`${config.cardsServiceUrl}/internal/boards/${encodeURIComponent(boardId)}/meta`, {
      method: "POST",
      headers: internalHeaders(),
      body: JSON.stringify({ boardTitle }),
      signal: AbortSignal.timeout(3000),
    });
  } catch {
    // Best-effort
  }
}
