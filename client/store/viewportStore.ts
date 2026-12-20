import {
  fitRect,
  IDENTITY_VIEWPORT,
  panBy as panViewport,
  zoomAt as applyZoomAt,
  zoomBy as applyZoomBy,
  type Vec2,
  type Viewport,
} from "@shared/canvas";
import type { Element } from "@shared/types";
import { create } from "zustand";

export interface SurfaceRect {
  /** Offset of the canvas origin inside the client area (top bar / toolbar / inspector chrome). */
  x: number;
  y: number;
  w: number;
  h: number;
}

// The canvas is inset by the chrome, so its rect — not the window — is the viewport.
// Kept outside the store: it is layout data, not render state.
let surface: SurfaceRect | null = null;

export function setSurface(rect: SurfaceRect | null): void {
  surface = rect;
}

/** Screen offset of the canvas origin; client coords minus this are surface coords. */
export function surfaceOrigin(): Vec2 {
  return surface ? { x: surface.x, y: surface.y } : { x: 0, y: 0 };
}

export function viewportSize(): { w: number; h: number } {
  if (surface) return { w: surface.w, h: surface.h };
  if (typeof window === "undefined") return { w: 0, h: 0 };
  return { w: window.innerWidth, h: window.innerHeight };
}

export function viewportCenter(): Vec2 {
  const size = viewportSize();
  return { x: size.w / 2, y: size.h / 2 };
}

export interface ViewportStore {
  tx: number;
  ty: number;
  k: number;
  set(v: Viewport): void;
  panBy(dx: number, dy: number): void;
  zoomAt(anchor: Vec2, factor: number): void;
  zoomTo(k: number, anchor?: Vec2): void;
  fitAll(elements: Element[], size: { w: number; h: number }): void;
  reset(): void;
}

export const useViewportStore = create<ViewportStore>((set, get) => ({
  tx: IDENTITY_VIEWPORT.tx,
  ty: IDENTITY_VIEWPORT.ty,
  k: IDENTITY_VIEWPORT.k,
  set: (v) => set({ tx: v.tx, ty: v.ty, k: v.k }),
  panBy: (dx, dy) => set(panViewport(get(), dx, dy)),
  // `factor` is relative to the current zoom; the shared helper takes an absolute target.
  zoomAt: (anchor, factor) => set(applyZoomBy(get(), anchor, factor)),
  zoomTo: (k, anchor) => set(applyZoomAt(get(), anchor ?? viewportCenter(), k)),
  fitAll: (elements, size) => {
    if (elements.length === 0) {
      set({ ...IDENTITY_VIEWPORT });
      return;
    }
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const element of elements) {
      minX = Math.min(minX, element.x);
      minY = Math.min(minY, element.y);
      maxX = Math.max(maxX, element.x + element.w);
      maxY = Math.max(maxY, element.y + element.h);
    }
    set(
      fitRect(get(), { x: minX, y: minY, w: maxX - minX, h: maxY - minY }, size),
    );
  },
  reset: () => set({ ...IDENTITY_VIEWPORT }),
}));
