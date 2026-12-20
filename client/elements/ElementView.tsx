import { Lock } from "lucide-react";
import { memo, type ReactElement } from "react";
import { isElementLocked } from "@shared/elements";
import { can } from "@shared/permissions";
import type { Element } from "@shared/types";
import { useBoardStore } from "@/store/boardStore";
import { ErrorBoundary } from "@/components/ErrorBoundary";
import { WidgetView } from "@/widgets/WidgetView";
import { ArrowView } from "./ArrowView";
import { AudioView } from "./AudioView";
import { FreehandView } from "./FreehandView";
import { ImageView } from "./ImageView";
import { ShapeView } from "./ShapeView";
import { StickyView } from "./StickyView";
import { TextView } from "./TextView";
import { VideoView } from "./VideoView";

// Positioned root for one element; DOM order (sortByZ) is the paint order, no z-index.
// Memoised: a drag replaces only the dragged element objects, so the rest of the board skips re-rendering.
export const ElementView = memo(function ElementView({ element, editing }: { element: Element; editing?: boolean }) {
  const role = useBoardStore((s) => s.role);
  const locked = isElementLocked(element);
  const canLock = can(role, "element:lock");
  // Teachers see locked fragments normally (with a hint); students get a blurred cover.
  const hidden = locked && !canLock;
  // Arrows and freehand are thin strokes: their bounding box must not catch clicks, only the line.
  const contourOnly = element.kind === "arrow" || element.kind === "freehand";
  return (
    <div
      data-element-id={element.id}
      data-element-root
      className={contourOnly ? "absolute pointer-events-none" : "absolute"}
      style={{ left: element.x, top: element.y, width: element.w, height: element.h }}
    >
      <div
        className={
          hidden
            ? "pointer-events-none h-full w-full select-none blur-[6px] opacity-60"
            : "h-full w-full"
        }
        aria-hidden={hidden || undefined}
      >
        <ErrorBoundary label={element.id} resetKey={`${element.kind}:${element.version}`}>
          {renderBody(element, Boolean(editing))}
        </ErrorBoundary>
      </div>
      {hidden ? (
        <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center gap-1 rounded-md border border-dashed border-neutral-400 bg-white/40 text-neutral-500">
          <Lock size={18} aria-hidden />
          <span className="text-[11px] font-medium uppercase tracking-wide">Locked</span>
        </div>
      ) : null}
      {locked && canLock ? (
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
