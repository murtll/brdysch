import type { Role } from "@shared/types";
import { api } from "./client";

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

export function getBoardNotebook(boardId: string): Promise<NotebookState> {
  return api.get<NotebookState>(`/boards/${encodeURIComponent(boardId)}/notebook`);
}

export function createNotebookDeck(
  boardId: string,
  input: { title: string; language?: string },
): Promise<NotebookDeckDetail> {
  return api.post<NotebookDeckDetail>(`/boards/${encodeURIComponent(boardId)}/notebook/decks`, input);
}

export function getNotebookDeck(boardId: string, deckId: string): Promise<NotebookDeckDetail> {
  return api.get<NotebookDeckDetail>(
    `/boards/${encodeURIComponent(boardId)}/notebook/decks/${encodeURIComponent(deckId)}`,
  );
}

export async function addNotebookCard(
  boardId: string,
  deckId: string,
  input: { front: string; back: string; example?: string },
): Promise<NotebookCard> {
  const res = await api.post<{ card: NotebookCard }>(
    `/boards/${encodeURIComponent(boardId)}/notebook/decks/${encodeURIComponent(deckId)}/cards`,
    input,
  );
  return res.card;
}

export async function updateNotebookCard(
  boardId: string,
  deckId: string,
  cardId: string,
  patch: { front?: string; back?: string; example?: string },
): Promise<NotebookCard> {
  const res = await api.patch<{ card: NotebookCard }>(
    `/boards/${encodeURIComponent(boardId)}/notebook/decks/${encodeURIComponent(deckId)}/cards/${encodeURIComponent(cardId)}`,
    patch,
  );
  return res.card;
}

export function deleteNotebookCard(boardId: string, deckId: string, cardId: string): Promise<void> {
  return api.del(
    `/boards/${encodeURIComponent(boardId)}/notebook/decks/${encodeURIComponent(deckId)}/cards/${encodeURIComponent(cardId)}`,
  );
}

export function updateNotebookDeckSettings(
  boardId: string,
  deckId: string,
  input: {
    title?: string;
    language?: string;
    recipientMode?: "all_students" | "custom";
    selectedUserIds?: string[];
  },
): Promise<NotebookDeckDetail> {
  return api.patch<NotebookDeckDetail>(
    `/boards/${encodeURIComponent(boardId)}/notebook/decks/${encodeURIComponent(deckId)}/settings`,
    input,
  );
}

export function deleteNotebookDeck(boardId: string, deckId: string): Promise<void> {
  return api.del(
    `/boards/${encodeURIComponent(boardId)}/notebook/decks/${encodeURIComponent(deckId)}`,
  );
}
