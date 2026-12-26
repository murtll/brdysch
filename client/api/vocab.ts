import type { Role } from "@shared/types";
import { api } from "./client";

export interface VocabCard {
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

export interface VocabRecipient {
  userId: string;
  name: string;
  email: string;
  avatarUrl: string | null;
  boardRole: Role;
  source: "auto_student" | "manual";
  included: boolean;
}

export interface VocabDeckState {
  deck: {
    id: string;
    title: string;
    language?: string;
    recipientMode: "all_students" | "custom";
    cardCount: number;
    updatedAt: number;
  };
  cards: VocabCard[];
  recipients: VocabRecipient[];
  canManage: boolean;
}

export function getVocabDeck(boardId: string, elementId: string): Promise<VocabDeckState> {
  return api.get<VocabDeckState>(
    `/boards/${encodeURIComponent(boardId)}/widgets/${encodeURIComponent(elementId)}/vocab`,
  );
}

export async function addVocabCard(
  boardId: string,
  elementId: string,
  input: { front: string; back: string; example?: string },
): Promise<VocabCard> {
  const res = await api.post<{ card: VocabCard }>(
    `/boards/${encodeURIComponent(boardId)}/widgets/${encodeURIComponent(elementId)}/vocab/cards`,
    input,
  );
  return res.card;
}

export async function updateVocabCard(
  boardId: string,
  elementId: string,
  cardId: string,
  patch: { front?: string; back?: string; example?: string },
): Promise<VocabCard> {
  const res = await api.patch<{ card: VocabCard }>(
    `/boards/${encodeURIComponent(boardId)}/widgets/${encodeURIComponent(elementId)}/vocab/cards/${encodeURIComponent(cardId)}`,
    patch,
  );
  return res.card;
}

export function deleteVocabCard(boardId: string, elementId: string, cardId: string): Promise<void> {
  return api.del(
    `/boards/${encodeURIComponent(boardId)}/widgets/${encodeURIComponent(elementId)}/vocab/cards/${encodeURIComponent(cardId)}`,
  );
}

export function updateVocabSettings(
  boardId: string,
  elementId: string,
  input: {
    title?: string;
    language?: string;
    recipientMode?: "all_students" | "custom";
    selectedUserIds?: string[];
  },
): Promise<VocabDeckState> {
  return api.patch<VocabDeckState>(
    `/boards/${encodeURIComponent(boardId)}/widgets/${encodeURIComponent(elementId)}/vocab/settings`,
    input,
  );
}
