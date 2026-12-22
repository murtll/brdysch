import type { PointerEvent as ReactPointerEvent } from "react";
import { HANDLES, type Handle } from "@shared/canvas";
import type { Element } from "@shared/types";
import { useGestureStore } from "@/store/gestureStore";

// Rendered inside the transformed canvas layer, in world coordinates, so the outline paints in the
// element z-order: a card stacked above a selected element covers its frame instead of the frame
// bleeding over it. Widths are divided by the zoom to keep the screen-space thickness constant.
const OUTLINE_SCREEN_PX = 1.5;
const HANDLE_SCREEN_PX = 9;

// Text height is always auto-fit, so only the two width handles are offered.
const TEXT_HANDLES: Handle[] = ["e", "w"];

function handlesFor(element: Element): Handle[] {
  return element.kind === "text" ? TEXT_HANDLES : HANDLES;
}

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

export interface SelectionFrameProps {
  element: Element;
  zoom: number;
  /** False for the parity pass when a single selection adds the handle set on a second frame. */
  withHandles?: boolean;
  onStartResize: (event: ReactPointerEvent<HTMLDivElement>, element: Element, handle: Handle) => void;
}

/** One element's selection outline (plus the 8 resize handles for a single selection), in world space. */
export function SelectionFrame({ element, zoom, withHandles = false, onStartResize }: SelectionFrameProps) {
  // Subscribed to the gesture store so the outline and handles follow drag/resize every frame.
  const gestureRect = useGestureStore((s) => s.rects?.[element.id]);
  const rect = gestureRect ?? { id: element.id, x: element.x, y: element.y, w: element.w, h: element.h };
  const k = Math.max(0.01, zoom);
  const outline = OUTLINE_SCREEN_PX / k;
  const handle = HANDLE_SCREEN_PX / k;

  return (
    <div
      data-selection-frame={element.id}
      className="pointer-events-none absolute"
      style={{ left: rect.x, top: rect.y, width: rect.w, height: rect.h }}
    >
      <div
        className="pointer-events-none absolute border-accent"
        style={{ inset: 0, borderWidth: outline }}
      />
      {withHandles
        ? handlesFor(element).map((h) => {
            const x = h.includes("w") ? 0 : h.includes("e") ? rect.w : rect.w / 2;
            const y = h.includes("n") ? 0 : h.includes("s") ? rect.h : rect.h / 2;
            return (
              <div
                key={h}
                data-handle={h}
                className="pointer-events-auto absolute rounded-[1px] border border-accent bg-surface"
                style={{
                  left: x - handle / 2,
                  top: y - handle / 2,
                  width: handle,
                  height: handle,
                  borderWidth: outline,
                  cursor: HANDLE_CURSOR[h],
                }}
                onPointerDown={(event) => onStartResize(event, element, h)}
              />
            );
          })
        : null}
    </div>
  );
}
