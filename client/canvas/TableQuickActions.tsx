import { Plus } from "lucide-react";
import { worldToScreen } from "@shared/canvas";
import { isElementLocked, isElementLockedForAll, isElementPinned } from "@shared/elements";
import { can } from "@shared/permissions";
import { addTableColumn, addTableRow, TABLE_MAX_COLS, TABLE_MAX_ROWS } from "@shared/table";
import { selectSelectedElements, useBoardStore } from "@/store/boardStore";
import { useGestureStore } from "@/store/gestureStore";
import { useViewportStore } from "@/store/viewportStore";

const BAR_THICKNESS = 24;
const BAR_GAP = 10;

export function TableQuickActions() {
  const selected = useBoardStore(selectSelectedElements);
  const editingId = useBoardStore((s) => s.editingId);
  const role = useBoardStore((s) => s.role);
  const connection = useBoardStore((s) => s.connection);
  const patchElement = useBoardStore((s) => s.patchElement);
  const dragging = useGestureStore((s) => s.rects !== null);
  const tx = useViewportStore((s) => s.tx);
  const ty = useViewportStore((s) => s.ty);
  const k = useViewportStore((s) => s.k);

  if (dragging || selected.length !== 1) return null;
  const element = selected[0];
  if (!element || element.kind !== "table" || editingId === element.id) return null;

  const editable =
    connection === "online" &&
    role !== null &&
    can(role, "element:update") &&
    !isElementPinned(element) &&
    !isElementLockedForAll(element) &&
    (!isElementLocked(element) || can(role, "element:lock"));

  if (!editable) return null;

  const topLeft = worldToScreen({ tx, ty, k }, element.x, element.y);
  const screenW = element.w * k;
  const screenH = element.h * k;
  const canAddRow = element.data.rows < TABLE_MAX_ROWS && screenW >= 24;
  const canAddCol = element.data.cols < TABLE_MAX_COLS && screenH >= 24;

  return (
    <>
      {canAddRow ? (
        <button
          type="button"
          title="Add row"
          aria-label="Add row"
          data-interactive="true"
          onPointerDown={(event) => event.stopPropagation()}
          onDoubleClick={(event) => event.stopPropagation()}
          onClick={() => {
            const patch = addTableRow(element);
            if (patch) patchElement(element.id, patch);
          }}
          style={{
            left: topLeft.x,
            top: topLeft.y + screenH + BAR_GAP,
            width: screenW,
            height: BAR_THICKNESS,
          }}
          className="pointer-events-auto absolute z-20 flex cursor-pointer items-center justify-center rounded-sm bg-accent text-white shadow-sm transition-colors hover:bg-accent-hover"
        >
          <Plus size={16} aria-hidden />
        </button>
      ) : null}

      {canAddCol ? (
        <button
          type="button"
          title="Add column"
          aria-label="Add column"
          data-interactive="true"
          onPointerDown={(event) => event.stopPropagation()}
          onDoubleClick={(event) => event.stopPropagation()}
          onClick={() => {
            const patch = addTableColumn(element);
            if (patch) patchElement(element.id, patch);
          }}
          style={{
            left: topLeft.x + screenW + BAR_GAP,
            top: topLeft.y,
            width: BAR_THICKNESS,
            height: screenH,
          }}
          className="pointer-events-auto absolute z-20 flex cursor-pointer items-center justify-center rounded-sm bg-accent text-white shadow-sm transition-colors hover:bg-accent-hover"
        >
          <Plus size={16} aria-hidden />
        </button>
      ) : null}
    </>
  );
}
