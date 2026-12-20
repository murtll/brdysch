// Transient state for an in-flight freehand/arrow preview. Kept out of BoardCanvas and the
// pointer hook's React state so a pointermove only re-renders the preview polyline, not the board.
// The points array is mutated in place; `version` is the change signal subscribers compare.

import { create } from "zustand";

export interface DrawPreview {
  kind: "freehand" | "arrow";
  points: number[];
  version: number;
}

export interface DrawingStore {
  preview: DrawPreview | null;
  setPreview(preview: DrawPreview | null): void;
}

let version = 0;

export function nextPreview(kind: DrawPreview["kind"], points: number[]): DrawPreview {
  version += 1;
  return { kind, points, version };
}

export const useDrawingStore = create<DrawingStore>((set) => ({
  preview: null,
  setPreview: (preview) => set({ preview }),
}));
