import type { Id } from "@shared/types";
import { create } from "zustand";

export interface UploadPlaceholder {
  id: Id;
  x: number;
  y: number;
  w: number;
  h: number;
  /** 0..1 */
  progress: number;
  label: string;
  previewUrl?: string;
}

interface UploadPlaceholderStore {
  items: Record<Id, UploadPlaceholder>;
  add(item: UploadPlaceholder): void;
  setProgress(id: Id, progress: number): void;
  remove(id: Id): void;
  clear(): void;
}

export const useUploadPlaceholderStore = create<UploadPlaceholderStore>((set) => ({
  items: {},
  add: (item) =>
    set((state) => ({
      items: { ...state.items, [item.id]: item },
    })),
  setProgress: (id, progress) =>
    set((state) => {
      const existing = state.items[id];
      if (!existing) return state;
      const clamped = Math.max(0, Math.min(1, progress));
      if (Math.abs(existing.progress - clamped) < 0.005) return state;
      return { items: { ...state.items, [id]: { ...existing, progress: clamped } } };
    }),
  remove: (id) =>
    set((state) => {
      if (!(id in state.items)) return state;
      const items = { ...state.items };
      delete items[id];
      return { items };
    }),
  clear: () => set({ items: {} }),
}));
