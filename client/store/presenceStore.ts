import type { Id } from "@shared/types";
import { create } from "zustand";

export interface Peer {
  connectionId: string;
  userId: Id;
  name: string;
  avatarUrl: string | null;
  color: string;
  x: number | null;
  y: number | null;
  elementIds: Id[];
}

export interface PresenceStore {
  peers: Record<string, Peer>;
  selfConnectionId: string | null;
  join(p: Omit<Peer, "x" | "y" | "elementIds">): void;
  leave(connectionId: string): void;
  cursor(connectionId: string, x: number, y: number): void;
  selection(connectionId: string, ids: Id[]): void;
  setSelf(connectionId: string | null): void;
  reset(): void;
}

export const CURSOR_TTL_MS = 30_000;

// Cursor timestamps live outside the store so the Peer shape stays exactly as specified.
const cursorSeenAt = new Map<string, number>();

export const usePresenceStore = create<PresenceStore>((set) => ({
  peers: {},
  selfConnectionId: null,
  join: (peer) =>
    set((state) => ({
      peers: {
        ...state.peers,
        [peer.connectionId]: { ...peer, x: null, y: null, elementIds: [] },
      },
    })),
  leave: (connectionId) =>
    set((state) => {
      if (!(connectionId in state.peers)) return state;
      const peers = { ...state.peers };
      delete peers[connectionId];
      cursorSeenAt.delete(connectionId);
      return { peers };
    }),
  cursor: (connectionId, x, y) =>
    set((state) => {
      const peer = state.peers[connectionId];
      if (!peer) return state;
      cursorSeenAt.set(connectionId, Date.now());
      return { peers: { ...state.peers, [connectionId]: { ...peer, x, y } } };
    }),
  selection: (connectionId, ids) =>
    set((state) => {
      const peer = state.peers[connectionId];
      if (!peer) return state;
      return { peers: { ...state.peers, [connectionId]: { ...peer, elementIds: ids } } };
    }),
  setSelf: (selfConnectionId) => set({ selfConnectionId }),
  reset: () => {
    cursorSeenAt.clear();
    set({ peers: {}, selfConnectionId: null });
  },
}));

/** Drops cursors that went quiet for longer than `ttlMs`; peers themselves stay listed. */
export function pruneStaleCursors(now = Date.now(), ttlMs = CURSOR_TTL_MS): void {
  const state = usePresenceStore.getState();
  let next: Record<string, Peer> | null = null;
  for (const peer of Object.values(state.peers)) {
    if (peer.x === null && peer.y === null) continue;
    const seenAt = cursorSeenAt.get(peer.connectionId) ?? 0;
    if (now - seenAt <= ttlMs) continue;
    next ??= { ...state.peers };
    next[peer.connectionId] = { ...peer, x: null, y: null };
  }
  if (next) usePresenceStore.setState({ peers: next });
}
