// Transient smart-guide state for the active drag gesture. Separate from boardStore/gestureStore so
// only the guides overlay re-renders when the snapped lines change, not every element.

import { create } from "zustand";
import type { PointSnapFeedback } from "@/canvas/arrowSnap";
import type { GuideLine, SpacingSegment } from "@/canvas/guides";

export interface GuidesStore {
  lines: GuideLine[];
  spacings: SpacingSegment[];
  pointSnap: PointSnapFeedback | null;
  setGuides(lines: GuideLine[], spacings: SpacingSegment[], pointSnap?: PointSnapFeedback | null): void;
  clear(): void;
}

export const useGuidesStore = create<GuidesStore>((set) => ({
  lines: [],
  spacings: [],
  pointSnap: null,
  setGuides: (lines, spacings, pointSnap = null) => set({ lines, spacings, pointSnap }),
  clear: () =>
    set((state) =>
      state.lines.length === 0 && state.spacings.length === 0 && state.pointSnap === null
        ? state
        : { lines: [], spacings: [], pointSnap: null },
    ),
}));
