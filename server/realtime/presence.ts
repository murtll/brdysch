// Per-connection awareness state (§14). One entry per socket, so two tabs of one user are two cursors.

import { presenceColor } from "../../shared/constants";
import type { Id } from "../../shared/types";

export interface PresenceEntry {
  connectionId: string;
  userId: Id;
  boardId: Id;
  name: string;
  avatarUrl: string | null;
  color: string;
  x: number | null;
  y: number | null;
  elementIds: Id[];
  joinedAt: number;
}

export interface PresenceInput {
  connectionId: string;
  userId: Id;
  boardId: Id;
  name: string;
  avatarUrl?: string | null;
}

export class PresenceRegistry {
  private readonly byConnection = new Map<string, PresenceEntry>();

  add(input: PresenceInput): PresenceEntry {
    const entry: PresenceEntry = {
      ...input,
      avatarUrl: input.avatarUrl ?? null,
      color: presenceColor(input.userId),
      x: null,
      y: null,
      elementIds: [],
      joinedAt: Date.now(),
    };
    this.byConnection.set(input.connectionId, entry);
    return entry;
  }

  remove(connectionId: string): void {
    this.byConnection.delete(connectionId);
  }

  get(connectionId: string): PresenceEntry | undefined {
    return this.byConnection.get(connectionId);
  }

  updateCursor(connectionId: string, x: number, y: number): void {
    const entry = this.byConnection.get(connectionId);
    if (!entry) return;
    entry.x = x;
    entry.y = y;
  }

  updateSelection(connectionId: string, elementIds: readonly Id[]): void {
    const entry = this.byConnection.get(connectionId);
    if (!entry) return;
    entry.elementIds = [...elementIds];
  }

  list(boardId?: Id): PresenceEntry[] {
    const entries = [...this.byConnection.values()].sort((a, b) => a.joinedAt - b.joinedAt);
    return boardId === undefined ? entries : entries.filter((entry) => entry.boardId === boardId);
  }

  forUserId(userId: Id, boardId?: Id): PresenceEntry[] {
    return this.list(boardId).filter((entry) => entry.userId === userId);
  }

  clear(): void {
    this.byConnection.clear();
  }

  get size(): number {
    return this.byConnection.size;
  }
}

export const presence = new PresenceRegistry();
