import type { Role } from "../../shared/types";
import { listMemberRows } from "../db/members";
import { config } from "./config";
import { ApiError } from "./errors";

export interface BoardMemberSyncInput {
  userId: string;
  role: Role;
}

export interface NotebookDeck {
  id: string;
  kind: "personal" | "board";
  ownerId: string;
  title: string;
  language: string;
  boardId: string | null;
  boardTitle: string | null;
  recipientMode: "all_students" | "custom";
  canEdit: boolean;
  cardCount: number;
  updatedAt: number;
}

export interface NotebookCard {
  id: string;
  deckId: string;
  front: string;
  back: string;
  example: string;
  createdBy: string;
  position: number;
  createdAt: number;
  updatedAt: number;
}

export interface NotebookRecipient {
  userId: string;
  name: string;
  email: string;
  avatarUrl: string | null;
  boardRole: Role;
  source: "auto_student" | "manual";
  included: boolean;
}

export interface NotebookDeckDetail {
  deck: NotebookDeck;
  cards: NotebookCard[];
  recipients: NotebookRecipient[];
}

export interface NotebookState {
  decks: NotebookDeck[];
  activeDeck: NotebookDeckDetail | null;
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

async function parseOrThrow<T>(res: Response): Promise<T> {
  if (res.status === 404) throw new ApiError("not_found");
  if (res.status === 403) throw new ApiError("forbidden");
  if (!res.ok) throw new ApiError("internal_error", `Cards service failed (${res.status})`);
  return (await res.json()) as T;
}

export async function listBoardNotebook(input: {
  boardId: string;
  userId: string;
  role: Role;
  boardTitle: string;
  members: BoardMemberSyncInput[];
}): Promise<NotebookState> {
  const base = requireCardsUrl();
  const params = new URLSearchParams({
    userId: input.userId,
    role: input.role,
    boardTitle: input.boardTitle,
    membersJson: JSON.stringify(input.members),
  });
  const res = await fetch(
    `${base}/internal/boards/${encodeURIComponent(input.boardId)}/notebook?${params.toString()}`,
    { method: "GET", headers: internalHeaders(false) },
  );
  return parseOrThrow<NotebookState>(res);
}

export async function createNotebookDeck(input: {
  boardId: string;
  userId: string;
  role: Role;
  title: string;
  boardTitle: string;
  language?: string;
  members: BoardMemberSyncInput[];
}): Promise<NotebookDeckDetail> {
  const base = requireCardsUrl();
  const { boardId, ...body } = input;
  const res = await fetch(`${base}/internal/boards/${encodeURIComponent(boardId)}/notebook/decks`, {
    method: "POST",
    headers: internalHeaders(),
    body: JSON.stringify(body),
  });
  return parseOrThrow<NotebookDeckDetail>(res);
}

export async function getNotebookDeck(input: {
  boardId: string;
  deckId: string;
  userId: string;
  role: Role;
  members: BoardMemberSyncInput[];
}): Promise<NotebookDeckDetail> {
  const base = requireCardsUrl();
  const params = new URLSearchParams({
    userId: input.userId,
    role: input.role,
    membersJson: JSON.stringify(input.members),
  });
  const res = await fetch(
    `${base}/internal/boards/${encodeURIComponent(input.boardId)}/notebook/decks/${encodeURIComponent(input.deckId)}?${params.toString()}`,
    { method: "GET", headers: internalHeaders(false) },
  );
  return parseOrThrow<NotebookDeckDetail>(res);
}

export async function addNotebookCard(input: {
  boardId: string;
  deckId: string;
  userId: string;
  role: Role;
  front: string;
  back: string;
  example?: string;
}): Promise<{ card: NotebookCard }> {
  const base = requireCardsUrl();
  const { boardId, deckId, ...body } = input;
  const res = await fetch(
    `${base}/internal/boards/${encodeURIComponent(boardId)}/notebook/decks/${encodeURIComponent(deckId)}/cards`,
    { method: "POST", headers: internalHeaders(), body: JSON.stringify(body) },
  );
  return parseOrThrow<{ card: NotebookCard }>(res);
}

export async function updateNotebookCard(input: {
  boardId: string;
  deckId: string;
  cardId: string;
  userId: string;
  role: Role;
  front?: string;
  back?: string;
  example?: string;
}): Promise<{ card: NotebookCard }> {
  const base = requireCardsUrl();
  const { boardId, deckId, cardId, ...body } = input;
  const res = await fetch(
    `${base}/internal/boards/${encodeURIComponent(boardId)}/notebook/decks/${encodeURIComponent(deckId)}/cards/${encodeURIComponent(cardId)}`,
    { method: "PATCH", headers: internalHeaders(), body: JSON.stringify(body) },
  );
  return parseOrThrow<{ card: NotebookCard }>(res);
}

export async function deleteNotebookCard(input: {
  boardId: string;
  deckId: string;
  cardId: string;
  userId: string;
  role: Role;
}): Promise<void> {
  const base = requireCardsUrl();
  const params = new URLSearchParams({ userId: input.userId, role: input.role });
  const res = await fetch(
    `${base}/internal/boards/${encodeURIComponent(input.boardId)}/notebook/decks/${encodeURIComponent(input.deckId)}/cards/${encodeURIComponent(input.cardId)}?${params.toString()}`,
    { method: "DELETE", headers: internalHeaders(false) },
  );
  if (res.status === 404) throw new ApiError("not_found");
  if (res.status === 403) throw new ApiError("forbidden");
  if (!res.ok) throw new ApiError("internal_error", `Cards service failed (${res.status})`);
}

export async function updateNotebookDeckSettings(input: {
  boardId: string;
  deckId: string;
  userId: string;
  role: Role;
  title?: string;
  boardTitle?: string;
  language?: string;
  recipientMode?: "all_students" | "custom";
  selectedUserIds?: string[];
  members: BoardMemberSyncInput[];
}): Promise<NotebookDeckDetail> {
  const base = requireCardsUrl();
  const { boardId, deckId, ...body } = input;
  const res = await fetch(
    `${base}/internal/boards/${encodeURIComponent(boardId)}/notebook/decks/${encodeURIComponent(deckId)}/settings`,
    { method: "PATCH", headers: internalHeaders(), body: JSON.stringify(body) },
  );
  return parseOrThrow<NotebookDeckDetail>(res);
}

export async function deleteNotebookDeck(input: {
  boardId: string;
  deckId: string;
  userId: string;
  role: Role;
}): Promise<void> {
  const base = requireCardsUrl();
  const params = new URLSearchParams({ userId: input.userId, role: input.role });
  const res = await fetch(
    `${base}/internal/boards/${encodeURIComponent(input.boardId)}/notebook/decks/${encodeURIComponent(input.deckId)}?${params.toString()}`,
    { method: "DELETE", headers: internalHeaders(false) },
  );
  if (res.status === 404) throw new ApiError("not_found");
  if (res.status === 403) throw new ApiError("forbidden");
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
