import { Lock } from "lucide-react";
import { memo, type ReactElement } from "react";
import { clsx } from "clsx";
import { elementVisibility, isContourOnlyElement } from "@shared/elements";
import { can } from "@shared/permissions";
import type { Element } from "@shared/types";
import { useBoardStore } from "@/store/boardStore";
import { useGestureStore } from "@/store/gestureStore";
import { ErrorBoundary } from "@/components/ErrorBoundary";
import { WidgetView } from "@/widgets/WidgetView";
import { ArrowView } from "./ArrowView";
import { AudioView } from "./AudioView";
import { FreehandView } from "./FreehandView";
import { ImageView } from "./ImageView";
import { LockedCover } from "./LockedCover";
import { ShapeView } from "./ShapeView";
import { StickyView } from "./StickyView";
import { TableView } from "./TableView";
import { TextView } from "./TextView";
import { VideoView } from "./VideoView";

// Positioned root for one element; DOM order (sortByZ) is the paint order, no z-index.
// Memoised: during a drag/resize only the moving element's gesture selector changes, so the rest of
// the board skips re-rendering while ElementView and SelectionFrame stay pixel-locked.
export const ElementView = memo(function ElementView({ element, editing }: { element: Element; editing?: boolean }) {
  const role = useBoardStore((s) => s.role);
  const gestureRect = useGestureStore((s) => s.rects?.[element.id]);
  const visibility = elementVisibility(element);
  const canLock = can(role, "element:lock");
  const lockedForAll = visibility === "locked";
  // "locked" hides content from everyone (teacher sees the same cover as students, but can still select & unlock).
  // "teacher" hides content from students while teachers see it normally with a non-blocking cover behind it.
  const hidden = lockedForAll || (visibility === "teacher" && !canLock);
  const teacherCover = visibility === "teacher" && canLock;
  const x = gestureRect ? gestureRect.x : element.x;
  const y = gestureRect ? gestureRect.y : element.y;
  const w = gestureRect ? gestureRect.w : element.w;
  const h = gestureRect ? gestureRect.h : element.h;
  const bodyElement: Element =
    gestureRect &&
    (w !== element.w || h !== element.h || gestureRect.points !== undefined || gestureRect.data !== undefined)
      ? ({
          ...element,
          x,
          y,
          w,
          h,
          ...(gestureRect.points !== undefined || gestureRect.data !== undefined
            ? {
                data: {
                  ...(element.data as Record<string, unknown>),
                  ...(gestureRect.points !== undefined ? { points: gestureRect.points } : {}),
                  ...(gestureRect.data ?? {}),
                },
              }
            : {}),
        } as Element)
      : element;
  // Arrows, freehand, and unfilled shapes are contour-only: their bounding box must not catch clicks unless locked for all (teacher clicks cover).
  const contourOnly = isContourOnlyElement(bodyElement) && !(lockedForAll && canLock);

  return (
    <div
      data-element-id={element.id}
      data-element-root
      className={clsx("absolute", contourOnly && "pointer-events-none", hidden && !canLock && "pointer-events-none")}
      style={{ left: x, top: y, width: w, height: h }}
    >
      {teacherCover ? <LockedCover style={{ inset: -4 }} /> : null}
      {hidden ? (
        <>
          <div className="pointer-events-none h-full w-full rounded-md bg-surface-sunken/70" aria-hidden />
          <LockedCover style={{ inset: 0 }} />
        </>
      ) : (
        <div className="relative h-full w-full">
          <ErrorBoundary label={element.id} resetKey={`${element.kind}:${element.version}`}>
            {renderBody(bodyElement, Boolean(editing))}
          </ErrorBoundary>
        </div>
      )}
      {teacherCover ? (
        <div
          className="pointer-events-none absolute bottom-full left-1/2 z-10 mb-1 flex -translate-x-1/2 items-center gap-1 whitespace-nowrap rounded-sm border border-line bg-surface/90 px-2 py-0.5 text-[11px] font-medium text-ink-soft shadow-sm backdrop-blur-sm"
          title="Visible to teachers only — change visibility in the selection toolbar"
        >
          <Lock size={11} className="text-ink-muted" aria-hidden />
          <span>Teacher only</span>
        </div>
      ) : null}
    </div>
  );
});

function renderBody(element: Element, hideText: boolean): ReactElement {
  switch (element.kind) {
    case "sticky":
      return <StickyView element={element} hideText={hideText} />;
    case "text":
      return <TextView element={element} hideText={hideText} />;
    case "shape":
      return <ShapeView element={element} hideText={hideText} />;
    case "table":
      return <TableView element={element} editing={hideText} />;
    case "arrow":
      return <ArrowView element={element} />;
    case "freehand":
      return <FreehandView element={element} />;
    case "image":
      return <ImageView element={element} editing={hideText} />;
    case "audio":
      return <AudioView element={element} />;
    case "video":
      return <VideoView element={element} />;
    default:
      return (
        <div className="h-full w-full">
          <WidgetView element={element} />
        </div>
      );
  }
}
