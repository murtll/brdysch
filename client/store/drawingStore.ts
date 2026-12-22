// Transient state for an in-flight freehand/arrow/shape preview. Kept out of BoardCanvas and the
// pointer hook's React state so a pointermove only re-renders the preview overlay, not the board.
// The points array is mutated in place; `version` is the change signal subscribers compare.

import type { ShapeKind } from "@/store/uiStore";
import { create } from "zustand";

export interface DrawPreview {
  kind: "freehand" | "arrow";
  points: number[];
  version: number;
}

export interface ShapePreview {
  shape: ShapeKind;
  x: number;
  y: number;
  w: number;
  h: number;
}

/** Another peer's in-flight stroke, rendered as an overlay until they finish or go quiet. */
export interface PeerPreview {
  kind: "freehand" | "arrow";
  points: number[];
  stroke: string;
  strokeWidth: number;
  arrowhead?: "end" | "both" | "none";
  strokeDash?: "solid" | "dashed" | "dotted";
}

export interface DrawingStore {
  preview: DrawPreview | null;
  setPreview(preview: DrawPreview | null): void;
  shapePreview: ShapePreview | null;
  setShapePreview(preview: ShapePreview | null): void;
  /** connectionId -> that peer's current stroke. */
  peerPreviews: Record<string, PeerPreview>;
  setPeerPreview(connectionId: string, preview: PeerPreview | null): void;
  resetPeerPreviews(): void;
}

let version = 0;

export function nextPreview(kind: DrawPreview["kind"], points: number[]): DrawPreview {
  version += 1;
  return { kind, points, version };
}

export const useDrawingStore = create<DrawingStore>((set) => ({
  preview: null,
  setPreview: (preview) => set({ preview }),
  shapePreview: null,
  setShapePreview: (shapePreview) => set({ shapePreview }),
  peerPreviews: {},
  setPeerPreview: (connectionId, preview) =>
    set((state) => {
      const next = { ...state.peerPreviews };
      if (preview === null) delete next[connectionId];
      else next[connectionId] = preview;
      return { peerPreviews: next };
    }),
  resetPeerPreviews: () => set({ peerPreviews: {} }),
}));
