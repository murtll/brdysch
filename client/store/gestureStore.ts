// Transient state for an in-flight drag/resize: the live world rects of the moving elements.
// Kept out of boardStore so the canvas and inspector do not re-render every animation frame;
// only the moving ElementView(s) and SelectionFrame(s) subscribe to their own id.

import type { Id } from "@shared/types";
import { create } from "zustand";

export interface GestureRect {
  id: Id;
  x: number;
  y: number;
  w: number;
  h: number;
  points?: number[];
  /** Data fields that change mid-gesture (text width pinning `nowrap`). */
  data?: Record<string, unknown>;
}

export interface GestureStore {
  rects: Record<Id, GestureRect> | null;
  begin(rects: GestureRect[]): void;
  update(rects: GestureRect[]): void;
  end(): void;
}

export const useGestureStore = create<GestureStore>((set) => ({
  rects: null,
  begin: (rects) => set({ rects: Object.fromEntries(rects.map((rect) => [rect.id, rect])) }),
  update: (rects) => set({ rects: Object.fromEntries(rects.map((rect) => [rect.id, rect])) }),
  end: () => set({ rects: null }),
}));
