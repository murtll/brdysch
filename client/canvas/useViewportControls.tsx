import { useCallback, useEffect, type RefObject } from "react";
import { ZOOM_STEP } from "@shared/constants";
import { selectSortedElements, useBoardStore } from "@/store/boardStore";
import { surfaceOrigin, useViewportStore } from "@/store/viewportStore";

// Trackpad pinch arrives as ctrl+wheel; the exponential keeps zoom smooth per tick.
const WHEEL_ZOOM_SENSITIVITY = 0.0015;

function isTypingTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return (
    target.tagName === "INPUT" ||
    target.tagName === "TEXTAREA" ||
    target.tagName === "SELECT" ||
    target.isContentEditable
  );
}

export interface ViewportControls {
  zoomIn: () => void;
  zoomOut: () => void;
  fitAll: () => void;
}

export function useViewportControls(surfaceRef: RefObject<HTMLDivElement | null>): ViewportControls {
  const surfaceCentre = useCallback(() => {
    const el = surfaceRef.current;
    return { x: (el?.clientWidth ?? 0) / 2, y: (el?.clientHeight ?? 0) / 2 };
  }, [surfaceRef]);

  const zoomIn = useCallback(() => {
    useViewportStore.getState().zoomAt(surfaceCentre(), ZOOM_STEP);
  }, [surfaceCentre]);

  const zoomOut = useCallback(() => {
    useViewportStore.getState().zoomAt(surfaceCentre(), 1 / ZOOM_STEP);
  }, [surfaceCentre]);

  const fitAll = useCallback(() => {
    const el = surfaceRef.current;
    const size = { w: el?.clientWidth ?? window.innerWidth, h: el?.clientHeight ?? window.innerHeight };
    const elements = selectSortedElements(useBoardStore.getState());
    useViewportStore.getState().fitAll(elements, size);
  }, [surfaceRef]);

  useEffect(() => {
    const el = surfaceRef.current;
    if (!el) return;
    const onWheel = (event: WheelEvent) => {
      event.preventDefault();
      const viewport = useViewportStore.getState();
      if (event.ctrlKey || event.metaKey) {
        const origin = surfaceOrigin();
        const factor = Math.exp(-event.deltaY * WHEEL_ZOOM_SENSITIVITY);
        viewport.zoomAt({ x: event.clientX - origin.x, y: event.clientY - origin.y }, factor);
        return;
      }
      let dx = event.deltaX;
      let dy = event.deltaY;
      if (event.shiftKey) {
        const swap = dx;
        dx = dy;
        dy = swap;
      }
      viewport.panBy(-dx, -dy);
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, [surfaceRef]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.ctrlKey || event.metaKey || event.altKey) return;
      if (isTypingTarget(event.target)) return;
      if (event.key === "+" || event.key === "=") {
        event.preventDefault();
        zoomIn();
      } else if (event.key === "-" || event.key === "_") {
        event.preventDefault();
        zoomOut();
      } else if (event.key === "0") {
        event.preventDefault();
        fitAll();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [zoomIn, zoomOut, fitAll]);

  return { zoomIn, zoomOut, fitAll };
}
