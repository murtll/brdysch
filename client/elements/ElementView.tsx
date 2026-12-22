import { Lock } from "lucide-react";
import { memo, type ReactElement } from "react";
import { clsx } from "clsx";
import { isElementLocked } from "@shared/elements";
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
import { TextView } from "./TextView";
import { VideoView } from "./VideoView";

// Positioned root for one element; DOM order (sortByZ) is the paint order, no z-index.
// Memoised: during a drag/resize only the moving element's gesture selector changes, so the rest of
// the board skips re-rendering while ElementView and SelectionFrame stay pixel-locked.
export const ElementView = memo(function ElementView({ element, editing }: { element: Element; editing?: boolean }) {
  const role = useBoardStore((s) => s.role);
  const gestureRect = useGestureStore((s) => s.rects?.[element.id]);
  const locked = isElementLocked(element);
  const canLock = can(role, "element:lock");
  // Students get a blurred cover for a standalone locked element; a locked group is covered by one
  // group-wide rectangle from the overlay, so its members render nothing.
  const hidden = locked && !canLock;
  const grouped = element.groupId !== undefined;
  const groupHidden = hidden && grouped;
  // Teachers see locked content normally, with a non-blocking rectangle behind it.
  const teacherCover = locked && canLock && !grouped;
  // Arrows and freehand are thin strokes: their bounding box must not catch clicks, only the line.
  const contourOnly = element.kind === "arrow" || element.kind === "freehand";

  const x = gestureRect ? gestureRect.x : element.x;
  const y = gestureRect ? gestureRect.y : element.y;
  const w = gestureRect ? gestureRect.w : element.w;
  const h = gestureRect ? gestureRect.h : element.h;
  const bodyElement: Element =
    gestureRect && (w !== element.w || h !== element.h || gestureRect.points !== undefined)
      ? ({
          ...element,
          x,
          y,
          w,
          h,
          ...(gestureRect.points !== undefined
            ? { data: { ...(element.data as Record<string, unknown>), points: gestureRect.points } }
            : {}),
        } as Element)
      : element;

  return (
    <div
      data-element-id={element.id}
      data-element-root
      className={clsx("absolute", (contourOnly || groupHidden) && "pointer-events-none")}
      style={{ left: x, top: y, width: w, height: h }}
    >
      {teacherCover ? <LockedCover className="z-0" style={{ inset: -4 }} /> : null}
      {groupHidden ? null : (
        <div
          className={clsx(
            "h-full w-full",
            teacherCover && "relative z-10",
            hidden && "pointer-events-none select-none blur-[6px] opacity-60",
          )}
          aria-hidden={hidden || undefined}
        >
          <ErrorBoundary label={element.id} resetKey={`${element.kind}:${element.version}`}>
            {renderBody(bodyElement, Boolean(editing))}
          </ErrorBoundary>
        </div>
      )}
      {hidden && !grouped ? <LockedCover style={{ inset: 0 }} /> : null}
      {locked && canLock && !grouped ? (
        <div
          className="pointer-events-none absolute bottom-full left-1/2 z-10 mb-1 flex -translate-x-1/2 items-center gap-1 whitespace-nowrap rounded-pill border border-line bg-surface/90 px-2 py-0.5 text-[11px] font-medium text-ink-soft shadow-sm backdrop-blur-sm"
          title="Locked for students — unlock in the inspector"
        >
          <Lock size={11} className="text-ink-muted" aria-hidden />
          <span>Locked for students</span>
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
      return <ShapeView element={element} />;
    case "arrow":
      return <ArrowView element={element} />;
    case "freehand":
      return <FreehandView element={element} />;
    case "image":
      return <ImageView element={element} />;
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
