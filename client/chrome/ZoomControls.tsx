import { ZOOM_STEP } from "@shared/constants";
import { Maximize, Minus, Plus } from "lucide-react";
import { useBoardStore } from "@/store/boardStore";
import { useViewportStore, viewportCenter, viewportSize } from "@/store/viewportStore";

export function ZoomControls() {
  const k = useViewportStore((s) => s.k);
  const zoomAt = useViewportStore((s) => s.zoomAt);
  const zoomTo = useViewportStore((s) => s.zoomTo);
  const fitAll = useViewportStore((s) => s.fitAll);

  const buttonClass =
    "flex h-7 w-7 cursor-pointer items-center justify-center rounded-xs text-ink-soft hover:bg-surface-muted";

  return (
    <div className="flex items-center gap-0.5 rounded-sm border border-line bg-surface px-1 py-0.5 shadow-sm">
      <button
        type="button"
        aria-label="Zoom out"
        title="Zoom out"
        className={buttonClass}
        onClick={() => zoomAt(viewportCenter(), 1 / ZOOM_STEP)}
      >
        <Minus size={14} />
      </button>
      <button
        type="button"
        aria-label={`Zoom level ${Math.round(k * 100)} percent, reset to 100 percent`}
        title="Reset zoom to 100%"
        className="min-w-12 cursor-pointer rounded-xs px-1 py-1 text-[12px] tabular-nums text-ink-soft hover:bg-surface-muted"
        onClick={() => zoomTo(1)}
      >
        {Math.round(k * 100)}%
      </button>
      <button
        type="button"
        aria-label="Zoom in"
        title="Zoom in"
        className={buttonClass}
        onClick={() => zoomAt(viewportCenter(), ZOOM_STEP)}
      >
        <Plus size={14} />
      </button>
      <button
        type="button"
        aria-label="Fit all elements"
        title="Fit all elements"
        className={buttonClass}
        onClick={() => fitAll(Object.values(useBoardStore.getState().elements), viewportSize())}
      >
        <Maximize size={14} />
      </button>
    </div>
  );
}
