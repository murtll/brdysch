// Transient smart-guide state for the active drag gesture. Separate from boardStore/gestureStore so
// only the guides overlay re-renders when the snapped lines change, not every element.

import { create } from "zustand";
import type { GuideLine, SpacingSegment } from "@/canvas/guides";

export interface GuidesStore {
  lines: GuideLine[];
  spacings: SpacingSegment[];
  setGuides(lines: GuideLine[], spacings: SpacingSegment[]): void;
  clear(): void;
}

export const useGuidesStore = create<GuidesStore>((set) => ({
  lines: [],
  spacings: [],
  setGuides: (lines, spacings) => set({ lines, spacings }),
  clear: () => set((state) => (state.lines.length === 0 && state.spacings.length === 0 ? state : { lines: [], spacings: [] })),
}));
