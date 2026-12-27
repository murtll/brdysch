import type { PointerEvent as ReactPointerEvent } from "react";
import { HANDLES, type Handle } from "@shared/canvas";
import type { ArrowElement, Element } from "@shared/types";
import { useGestureStore } from "@/store/gestureStore";

// Rendered inside the transformed canvas layer, in world coordinates, so the outline paints in the
// element z-order: a card stacked above a selected element covers its frame instead of the frame
// bleeding over it. Resize handles sit in a separate top layer (`SelectionHandles`) so overlapping
// elements (e.g. text placed over a shape) never block resizing the selected element.
const OUTLINE_SCREEN_PX = 1.5;
const HANDLE_SCREEN_PX = 9;

// Horizontal handles wrap width; vertical handles scale fontSize while height stays auto-fit.
const TEXT_HANDLES: Handle[] = ["n", "s", "e", "w"];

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
  /** False when handles are rendered in the top-most `SelectionHandles` overlay. */
  withHandles?: boolean;
  onStartResize: (event: ReactPointerEvent<HTMLDivElement>, element: Element, handle: Handle) => void;
  onStartArrowEndpoint?: (
    event: ReactPointerEvent<HTMLDivElement>,
    element: ArrowElement,
    endpoint: "start" | "end",
  ) => void;
}

/** One element's selection outline, in world space. */
export function SelectionFrame({
  element,
  zoom,
  withHandles = false,
  onStartResize,
  onStartArrowEndpoint,
}: SelectionFrameProps) {
  // Subscribed to the gesture store so the outline and handles follow drag/resize every frame.
  const gestureRect = useGestureStore((s) => s.rects?.[element.id]);
  const rect = gestureRect ?? { id: element.id, x: element.x, y: element.y, w: element.w, h: element.h };
  const k = Math.max(0.01, zoom);
  const outline = OUTLINE_SCREEN_PX / k;
  const handle = HANDLE_SCREEN_PX / k;

  if (element.kind === "arrow") {
    const points = gestureRect?.points ?? element.data.points;
    const [x1 = 0, y1 = 0, x2 = 0, y2 = 0] = points;
    const endpoints: { key: "start" | "end"; x: number; y: number }[] = [
      { key: "start", x: x1, y: y1 },
      { key: "end", x: x2, y: y2 },
    ];
    return (
      <div
        data-selection-frame={element.id}
        className="pointer-events-none absolute"
        style={{ left: rect.x, top: rect.y, width: rect.w, height: rect.h }}
      >
        <svg
          width="100%"
          height="100%"
          viewBox={`0 0 ${Math.max(1, rect.w)} ${Math.max(1, rect.h)}`}
          className="pointer-events-none block overflow-visible text-accent"
        >
          <line x1={x1} y1={y1} x2={x2} y2={y2} stroke="currentColor" strokeWidth={outline} opacity={0.75} />
        </svg>
        {withHandles
          ? endpoints.map((ep) => (
              <div
                key={ep.key}
                data-handle={ep.key}
                className="pointer-events-auto absolute rounded-full border border-accent bg-surface"
                style={{
                  left: ep.x - handle / 2,
                  top: ep.y - handle / 2,
                  width: handle,
                  height: handle,
                  borderWidth: outline,
                  cursor: "grab",
                }}
                onPointerDown={(event) => onStartArrowEndpoint?.(event, element, ep.key)}
              />
            ))
          : null}
      </div>
    );
  }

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

/** Resize handles rendered above all elements so overlaid text/elements never block resizing. */
export function SelectionHandles({
  element,
  zoom,
  onStartResize,
  onStartArrowEndpoint,
}: {
  element: Element;
  zoom: number;
  onStartResize: (event: ReactPointerEvent<HTMLDivElement>, element: Element, handle: Handle) => void;
  onStartArrowEndpoint?: (
    event: ReactPointerEvent<HTMLDivElement>,
    element: ArrowElement,
    endpoint: "start" | "end",
  ) => void;
}) {
  const gestureRect = useGestureStore((s) => s.rects?.[element.id]);
  const rect = gestureRect ?? { id: element.id, x: element.x, y: element.y, w: element.w, h: element.h };
  const k = Math.max(0.01, zoom);
  const outline = OUTLINE_SCREEN_PX / k;
  const handle = HANDLE_SCREEN_PX / k;

  if (element.kind === "arrow") {
    const points = gestureRect?.points ?? element.data.points;
    const [x1 = 0, y1 = 0, x2 = 0, y2 = 0] = points;
    const endpoints: { key: "start" | "end"; x: number; y: number }[] = [
      { key: "start", x: x1, y: y1 },
      { key: "end", x: x2, y: y2 },
    ];
    return (
      <div
        data-selection-handles={element.id}
        className="pointer-events-none absolute"
        style={{ left: rect.x, top: rect.y, width: rect.w, height: rect.h }}
      >
        {endpoints.map((ep) => (
          <div
            key={ep.key}
            data-handle={ep.key}
            className="pointer-events-auto absolute rounded-full border border-accent bg-surface"
            style={{
              left: ep.x - handle / 2,
              top: ep.y - handle / 2,
              width: handle,
              height: handle,
              borderWidth: outline,
              cursor: "grab",
            }}
            onPointerDown={(event) => onStartArrowEndpoint?.(event, element, ep.key)}
          />
        ))}
      </div>
    );
  }

  return (
    <div
      data-selection-handles={element.id}
      className="pointer-events-none absolute"
      style={{ left: rect.x, top: rect.y, width: rect.w, height: rect.h }}
    >
      {handlesFor(element).map((h) => {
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
      })}
    </div>
  );
}
