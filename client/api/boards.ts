import type { Board, BoardSummary, Element, Invite, MemberSummary, Role } from "@shared/types";
import { api } from "./client";

export interface BoardDetail {
  board: Board;
  role: Role;
  members: MemberSummary[];
  invites?: Invite[];
}

export interface ElementSnapshot {
  rev: number;
  elements: Element[];
}

export async function listBoards(): Promise<BoardSummary[]> {
  const res = await api.get<{ boards: BoardSummary[] }>("/boards");
  return res.boards;
}

export async function createBoard(title: string): Promise<Board> {
  const res = await api.post<{ board: Board }>("/boards", { title });
  return res.board;
}

export function getBoard(boardId: string): Promise<BoardDetail> {
  return api.get<BoardDetail>(`/boards/${encodeURIComponent(boardId)}`);
}

export async function renameBoard(boardId: string, title: string): Promise<Board> {
  const res = await api.patch<{ board: Board }>(`/boards/${encodeURIComponent(boardId)}`, { title });
  return res.board;
}

export function getElements(boardId: string): Promise<ElementSnapshot> {
  return api.get<ElementSnapshot>(`/boards/${encodeURIComponent(boardId)}/elements`);
}

export function createElementsBatch(boardId: string, elements: Element[]): Promise<ElementSnapshot> {
  return api.post<ElementSnapshot>(`/boards/${encodeURIComponent(boardId)}/elements/batch`, { elements });
}
