import { useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { clsx } from "clsx";
import { screenToWorld } from "@shared/canvas";
import { cssColor } from "@shared/color";
import { DRAG_PATCH_MS } from "@shared/constants";
import { isElementLocked, isElementLockedForAll, isElementPinned } from "@shared/elements";
import { fontFamilyStack } from "@shared/fonts";
import { can } from "@shared/permissions";
import {
  MIN_TABLE_ROW_H,
  TABLE_CELL_PAD_X,
  TABLE_CELL_PAD_Y,
  resizeTableColDivider,
  resizeTableRowDivider,
  resolveTableTrackSizes,
  tableCellEffectiveStyle,
} from "@shared/table";
import { fitTextBox } from "@shared/textMeasure";
import type { ElementPatch, TableElement } from "@shared/types";
import { canvasTextMeasure } from "@/lib/textSize";
import { setGestureIds, useBoardStore } from "@/store/boardStore";
import { useGestureStore } from "@/store/gestureStore";
import { surfaceOrigin, useViewportStore } from "@/store/viewportStore";
import { useTableBridge } from "./tableBridge";
import { RichText } from "./TextView";

export function TableView({ element, editing }: { element: TableElement; editing?: boolean }) {
  const { data } = element;
  const w = Math.max(1, element.w);
  const h = Math.max(1, element.h);

  const selectedIds = useBoardStore((s) => s.selectedIds);
  const role = useBoardStore((s) => s.role);
  const connection = useBoardStore((s) => s.connection);
  const editingId = useBoardStore((s) => s.editingId);
  const dragging = useGestureStore((s) => s.rects !== null);
  const k = useViewportStore((s) => s.k);

  const activeCell = useTableBridge((s) =>
    s.activeCell?.elementId === element.id ? s.activeCell : null,
  );
  const editingCell = useTableBridge((s) =>
    s.editingCell?.elementId === element.id ? s.editingCell : null,
  );

  const [hoveredCol, setHoveredCol] = useState<number | null>(null);
  const [hoveredRow, setHoveredRow] = useState<number | null>(null);
  const dividerTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastSendRef = useRef(0);

  const isSingleSelected = selectedIds.length === 1 && selectedIds[0] === element.id;
  const canEdit =
    connection === "online" &&
    role !== null &&
    can(role, "element:update") &&
    !isElementPinned(element) &&
    !isElementLockedForAll(element) &&
    (!isElementLocked(element) || can(role, "element:lock"));

  const showDividers = isSingleSelected && canEdit && !editing && editingId !== element.id;

  const colPx = resolveTableTrackSizes(data.colWidths, data.cols, w);
  const rowPx = resolveTableTrackSizes(data.rowHeights, data.rows, h);

  const bw = data.borderEnabled === false ? 0 : Math.max(0, data.borderWidth);
  const borderColor = cssColor(data.borderColor, "#9ca3af") ?? "#9ca3af";

  const colBoundaries: number[] = [];
  let accX = 0;
  for (let c = 0; c < data.cols - 1; c += 1) {
    accX += colPx[c] ?? 0;
    colBoundaries.push(accX);
  }
  const rowBoundaries: number[] = [];
  let accY = 0;
  for (let r = 0; r < data.rows - 1; r += 1) {
    accY += rowPx[r] ?? 0;
    rowBoundaries.push(accY);
  }

  const startDividerDrag = (
    event: ReactPointerEvent<HTMLDivElement>,
    kind: "col" | "row",
    index: number,
  ) => {
    if (!showDividers || event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();

    const board = useBoardStore.getState();
    const snapshot = board.elements[element.id];
    if (!snapshot || snapshot.kind !== "table") return;

    const origin = surfaceOrigin();
    const toWorld = (clientX: number, clientY: number) =>
      screenToWorld(useViewportStore.getState(), clientX - origin.x, clientY - origin.y);
    const startWorld = toWorld(event.clientX, event.clientY);

    let minRowH = MIN_TABLE_ROW_H;
    if (kind === "row") {
      const measure = canvasTextMeasure();
      const rowCells = snapshot.data.cells[index] ?? [];
      const rowCols = resolveTableTrackSizes(snapshot.data.colWidths, snapshot.data.cols, snapshot.w);
      if (measure) {
        for (let c = 0; c < rowCells.length; c += 1) {
          const cell = rowCells[c];
          if (!cell || cell.text.length === 0) continue;
          const style = tableCellEffectiveStyle(snapshot.data, cell);
          const fit = fitTextBox(
            {
              text: cell.text,
              marks: cell.marks,
              lists: cell.lists,
              fontSize: style.fontSize,
              lineHeight: style.lineHeight,
              fontFamily: style.fontFamily,
              nowrap: false,
              w: Math.max(16, (rowCols[c] ?? 60) - TABLE_CELL_PAD_X * 2),
              h: 0,
            },
            measure,
            { w: 16, h: style.fontSize * style.lineHeight },
          );
          minRowH = Math.max(minRowH, fit.h + TABLE_CELL_PAD_Y * 2);
        }
      }
    }

    setGestureIds([snapshot.id]);
    let moved = false;

    const buildPatch = (clientX: number, clientY: number): ElementPatch | null => {
      const world = toWorld(clientX, clientY);
      return kind === "col"
        ? resizeTableColDivider(snapshot, index, world.x - startWorld.x)
        : resizeTableRowDivider(snapshot, index, world.y - startWorld.y, minRowH);
    };

    const pushThrottled = (patch: ElementPatch) => {
      const now = performance.now();
      if (now - lastSendRef.current >= DRAG_PATCH_MS) {
        lastSendRef.current = now;
        useBoardStore.getState().gestureUpdate(snapshot.id, patch);
        return;
      }
      if (dividerTimerRef.current !== null) return;
      dividerTimerRef.current = setTimeout(
        () => {
          dividerTimerRef.current = null;
          lastSendRef.current = performance.now();
          useBoardStore.getState().gestureUpdate(snapshot.id, patch);
        },
        Math.max(0, DRAG_PATCH_MS - (now - lastSendRef.current)),
      );
    };

    const finish = (commitEvent: PointerEvent | null) => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onCancel);
      if (dividerTimerRef.current !== null) {
        clearTimeout(dividerTimerRef.current);
        dividerTimerRef.current = null;
      }
      if (commitEvent && moved) {
        const patch = buildPatch(commitEvent.clientX, commitEvent.clientY);
        if (patch) useBoardStore.getState().commitGesture(snapshot.id, patch, snapshot);
      }
      useGestureStore.getState().end();
      setGestureIds([]);
    };

    const onMove = (moveEvent: PointerEvent) => {
      if (moveEvent.buttons === 0) {
        finish(moveEvent);
        return;
      }
      moved = true;
      const patch = buildPatch(moveEvent.clientX, moveEvent.clientY);
      if (!patch) return;
      useGestureStore.getState().update([
        {
          id: snapshot.id,
          x: snapshot.x,
          y: snapshot.y,
          w: patch.w ?? snapshot.w,
          h: patch.h ?? snapshot.h,
          ...(patch.data ? { data: patch.data } : {}),
        },
      ]);
      pushThrottled(patch);
    };
    const onUp = (upEvent: PointerEvent) => finish(upEvent);
    const onCancel = () => finish(null);

    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onCancel);
  };

  const hitThickness = Math.max(6, 8 / Math.max(0.2, k));
  const highlightThickness = Math.max(1.5, 2 / Math.max(0.2, k));

  return (
    <div className="relative h-full w-full">
      <div
        className="grid h-full w-full overflow-hidden"
        style={{
          gridTemplateColumns: colPx.map((cw) => `${cw}px`).join(" "),
          gridTemplateRows: rowPx.map((rh) => `${rh}px`).join(" "),
        }}
      >
        {data.cells.map((row, rIdx) =>
          row.map((cell, cIdx) => {
            const style = tableCellEffectiveStyle(data, cell);
            const isEditingCell = editing && editingCell?.row === rIdx && editingCell?.col === cIdx;
            const isActiveCell =
              isSingleSelected &&
              !dragging &&
              !isEditingCell &&
              activeCell?.row === rIdx &&
              activeCell?.col === cIdx;
            const vClass =
              style.vAlign === "top"
                ? "justify-start"
                : style.vAlign === "bottom"
                  ? "justify-end"
                  : "justify-center";

            return (
              <div
                key={`${rIdx}-${cIdx}`}
                data-table-cell={`${rIdx},${cIdx}`}
                className={clsx("relative flex min-h-0 min-w-0 flex-col overflow-hidden", vClass)}
                style={{
                  backgroundColor: style.fill ? cssColor(style.fill) : undefined,
                  padding: `${TABLE_CELL_PAD_Y}px ${TABLE_CELL_PAD_X}px`,
                }}
              >
                {cell.text.length > 0 ? (
                  <div
                    data-align={style.align}
                    className="rt-content max-h-full w-full whitespace-pre-wrap break-words [overflow-wrap:anywhere]"
                    style={{
                      fontSize: style.fontSize,
                      lineHeight: style.lineHeight,
                      fontFamily: fontFamilyStack(style.fontFamily),
                      color: cssColor(style.textColor, "#111827"),
                      textAlign: style.align,
                      visibility: isEditingCell ? "hidden" : "visible",
                    }}
                  >
                    <RichText
                      text={cell.text}
                      marks={cell.marks}
                      lists={cell.lists}
                      color={style.textColor}
                    />
                  </div>
                ) : null}
                {isActiveCell ? (
                  <div
                    aria-hidden
                    className="pointer-events-none absolute inset-0 z-10 border-accent"
                    style={{ borderWidth: Math.max(1.5, 2 / Math.max(0.2, k)) }}
                  />
                ) : null}
              </div>
            );
          }),
        )}
      </div>

      {bw > 0 ? (
        <svg
          width="100%"
          height="100%"
          viewBox={`0 0 ${w} ${h}`}
          preserveAspectRatio="none"
          className="pointer-events-none absolute inset-0 block overflow-visible"
        >
          <rect
            x={bw / 2}
            y={bw / 2}
            width={Math.max(0, w - bw)}
            height={Math.max(0, h - bw)}
            fill="none"
            stroke={borderColor}
            strokeWidth={bw}
          />
          {colBoundaries.map((bx, idx) => (
            <line key={`v-${idx}`} x1={bx} y1={0} x2={bx} y2={h} stroke={borderColor} strokeWidth={bw} />
          ))}
          {rowBoundaries.map((by, idx) => (
            <line key={`h-${idx}`} x1={0} y1={by} x2={w} y2={by} stroke={borderColor} strokeWidth={bw} />
          ))}
        </svg>
      ) : null}

      {showDividers
        ? colBoundaries.map((bx, idx) => (
            <div
              key={`col-div-${idx}`}
              data-interactive="true"
              data-table-col-divider={idx}
              onPointerEnter={() => setHoveredCol(idx)}
              onPointerLeave={() => setHoveredCol((prev) => (prev === idx ? null : prev))}
              onPointerDown={(event) => startDividerDrag(event, "col", idx)}
              style={{
                left: bx - hitThickness / 2,
                top: 0,
                width: hitThickness,
                height: h,
                cursor: "col-resize",
              }}
              className="absolute z-20 flex justify-center"
            >
              {hoveredCol === idx ? (
                <div className="h-full bg-accent" style={{ width: highlightThickness }} />
              ) : null}
            </div>
          ))
        : null}

      {showDividers
        ? rowBoundaries.map((by, idx) => (
            <div
              key={`row-div-${idx}`}
              data-interactive="true"
              data-table-row-divider={idx}
              onPointerEnter={() => setHoveredRow(idx)}
              onPointerLeave={() => setHoveredRow((prev) => (prev === idx ? null : prev))}
              onPointerDown={(event) => startDividerDrag(event, "row", idx)}
              style={{
                left: 0,
                top: by - hitThickness / 2,
                width: w,
                height: hitThickness,
                cursor: "row-resize",
              }}
              className="absolute z-20 flex flex-col justify-center"
            >
              {hoveredRow === idx ? (
                <div className="w-full bg-accent" style={{ height: highlightThickness }} />
              ) : null}
            </div>
          ))
        : null}
    </div>
  );
}
