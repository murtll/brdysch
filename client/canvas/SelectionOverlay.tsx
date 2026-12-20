import type { PointerEvent as ReactPointerEvent } from "react";
import { HANDLES, worldToScreen, type Handle, type Viewport } from "@shared/canvas";
import type { Element } from "@shared/types";
import { useGestureStore } from "@/store/gestureStore";

const HANDLE_SIZE = 9;

const HANDLE_CURSOR: Record<Handle, string> = {
  n: "ns-resize",
  s: "ns-resize",
  e: "ew-resize",
  w: "ew-resize",
  ne: "nesw-resize",
  sw: "nesw-resize",
  nw: "nwse-resize",
  se: "nwse-resize",
};

export interface SelectionOverlayProps {
  elements: Element[];
  viewport: Viewport;
  onStartResize: (event: ReactPointerEvent<HTMLDivElement>, element: Element, handle: Handle) => void;
}

// Outlines live in screen space so the 1.5 px line and 9 px handles never scale with zoom.
export function SelectionOverlay({ elements, viewport, onStartResize }: SelectionOverlayProps) {
  // Subscribed to the gesture store so outlines and handles follow drag/resize every frame.
  const gestureRects = useGestureStore((s) => s.rects);
  if (elements.length === 0) return null;
  const rectOf = (element: Element) => {
    const live = gestureRects?.[element.id];
    return live ?? { id: element.id, x: element.x, y: element.y, w: element.w, h: element.h };
  };
  const single = elements.length === 1 ? elements[0] : undefined;

  return (
    <div className="pointer-events-none absolute inset-0 overflow-hidden">
      {elements.map((element) => {
        const rect = rectOf(element);
        const origin = worldToScreen(viewport, rect.x, rect.y);
        return (
          <div
            key={element.id}
            className="absolute border-[1.5px] border-blue-500"
            style={{
              left: origin.x,
              top: origin.y,
              width: rect.w * viewport.k,
              height: rect.h * viewport.k,
            }}
          />
        );
      })}
      {single ? (
        <HandleSet element={single} rect={rectOf(single)} viewport={viewport} onStartResize={onStartResize} />
      ) : null}
    </div>
  );
}

function HandleSet({
  element,
  rect,
  viewport,
  onStartResize,
}: {
  element: Element;
  rect: { x: number; y: number; w: number; h: number };
  viewport: Viewport;
  onStartResize: (event: ReactPointerEvent<HTMLDivElement>, element: Element, handle: Handle) => void;
}) {
  const origin = worldToScreen(viewport, rect.x, rect.y);
  const width = rect.w * viewport.k;
  const height = rect.h * viewport.k;

  return (
    <>
      {HANDLES.map((handle) => {
        const x = handle.includes("w")
          ? origin.x
          : handle.includes("e")
            ? origin.x + width
            : origin.x + width / 2;
        const y = handle.includes("n")
          ? origin.y
          : handle.includes("s")
            ? origin.y + height
            : origin.y + height / 2;
        return (
          <div
            key={handle}
            data-handle={handle}
            className="pointer-events-auto absolute rounded-[1px] border border-blue-500 bg-white"
            style={{
              left: x - HANDLE_SIZE / 2,
              top: y - HANDLE_SIZE / 2,
              width: HANDLE_SIZE,
              height: HANDLE_SIZE,
              cursor: HANDLE_CURSOR[handle],
            }}
            onPointerDown={(event) => onStartResize(event, element, handle)}
          />
        );
      })}
    </>
  );
}
