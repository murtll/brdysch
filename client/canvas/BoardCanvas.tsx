import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { patternStyle } from "@shared/background";
import { screenToWorld, worldToScreen, type Rect, type Vec2, type Viewport } from "@shared/canvas";
import { CURSOR_THROTTLE_MS } from "@shared/constants";
import { isElementLocked, isElementLockedForAll, isElementPinned } from "@shared/elements";
import { can } from "@shared/permissions";
import type { Element } from "@shared/types";
import { SelectionToolbar } from "@/chrome/SelectionToolbar";
import { ElementView } from "@/elements/ElementView";
import { ImageCropOverlay } from "@/elements/ImageCropOverlay";
import { TableCellEditor } from "@/elements/TableCellEditor";
import { useTableBridge } from "@/elements/tableBridge";
import { TextEditor } from "@/elements/TextEditor";
import { TableQuickActions } from "./TableQuickActions";
import { emitCursorMove, emitSelectionSet } from "@/realtime/socket";
import { selectSortedElements, useBoardStore } from "@/store/boardStore";
import { useGuidesStore } from "@/store/guidesStore";
import { useThemeStore } from "@/store/themeStore";
import { useUiStore } from "@/store/uiStore";
import { setSurface, surfaceOrigin, useViewportStore } from "@/store/viewportStore";
import { DrawingPreview } from "./DrawingPreview";
import { GuidesOverlay } from "./GuidesOverlay";
import { MarqueeRect } from "./MarqueeRect";
import { doubleClickAction } from "./groupFocus";
import { stackWithOverlays } from "./overlayOrder";
import { SelectionFrame, SelectionHandles } from "./SelectionOverlay";
import { UploadPlaceholders } from "./UploadPlaceholders";
import { usePointerInteraction } from "./usePointerInteraction";
import { useViewportControls } from "./useViewportControls";

function screenRect(rect: Rect, viewport: Viewport): Rect {
  const origin = worldToScreen(viewport, rect.x, rect.y);
  return { x: origin.x, y: origin.y, w: rect.w * viewport.k, h: rect.h * viewport.k };
}

export function BoardCanvas() {
  const [surfaceSize, setSurfaceSize] = useState({ w: 0, h: 0 });
  const surfaceRef = useRef<HTMLDivElement | null>(null);
  const elements = useBoardStore(selectSortedElements);
  const selectedIds = useBoardStore((state) => state.selectedIds);
  const editingId = useBoardStore((state) => state.editingId);
  const role = useBoardStore((state) => state.role);
  const status = useBoardStore((state) => state.status);
  const tx = useViewportStore((state) => state.tx);
  const ty = useViewportStore((state) => state.ty);
  const k = useViewportStore((state) => state.k);
  const tool = useUiStore((state) => state.tool);
  const sidebarPosition = useUiStore((state) => state.sidebarPosition);
  const connection = useBoardStore((state) => state.connection);
  const background = useBoardStore((state) => state.board?.background);
  const theme = useThemeStore((state) => state.theme);
  const guideLines = useGuidesStore((state) => state.lines);
  const guideSpacings = useGuidesStore((state) => state.spacings);
  const guidePointSnap = useGuidesStore((state) => state.pointSnap);

  const viewport = useMemo<Viewport>(() => ({ tx, ty, k }), [tx, ty, k]);
  const pattern = useMemo(
    () => (background ? patternStyle(background, theme, viewport) : null),
    [background, theme, viewport],
  );
  const interaction = usePointerInteraction(surfaceRef);
  useViewportControls(surfaceRef);

  // Elements and their selection frames interleaved in paint order so frames never cover elements
  // stacked above them.
  const stack = useMemo(() => stackWithOverlays(elements, selectedIds), [elements, selectedIds]);
  const editing = useMemo(
    () => (editingId ? elements.find((element) => element.id === editingId) : undefined),
    [editingId, elements],
  );
  const singleSelected = useMemo(() => {
    if (selectedIds.length !== 1) return null;
    const id = selectedIds[0];
    if (!id || id === editingId) return null;
    return elements.find((element) => element.id === id) ?? null;
  }, [editingId, elements, selectedIds]);
  const cursorRef = useRef<{ last: number; timer: ReturnType<typeof setTimeout> | null; pending: Vec2 | null }>(
    { last: 0, timer: null, pending: null },
  );

  const measureSurface = useCallback(() => {
    const el = surfaceRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    setSurface({ x: rect.left, y: rect.top, w: rect.width, h: rect.height });
    setSurfaceSize((prev) => (prev.w === rect.width && prev.h === rect.height ? prev : { w: rect.width, h: rect.height }));
  }, []);

  // The canvas is inset by the chrome, so the viewport store measures this element, not the window.
  useEffect(() => {
    const el = surfaceRef.current;
    if (!el) return;
    measureSurface();
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(measureSurface);
    observer?.observe(el);
    window.addEventListener("resize", measureSurface);
    window.addEventListener("scroll", measureSurface, { passive: true });
    const vv = window.visualViewport;
    vv?.addEventListener("resize", measureSurface);
    vv?.addEventListener("scroll", measureSurface);
    return () => {
      observer?.disconnect();
      window.removeEventListener("resize", measureSurface);
      window.removeEventListener("scroll", measureSurface);
      vv?.removeEventListener("resize", measureSurface);
      vv?.removeEventListener("scroll", measureSurface);
      setSurface(null);
    };
  }, [measureSurface]);

  // Moving the toolbar between opposite edges (left<->right or top<->bottom) shifts rect.left/top
  // without changing surface width or height, so ResizeObserver alone would miss it.
  useLayoutEffect(() => {
    measureSurface();
  }, [sidebarPosition, connection, measureSurface]);

  useEffect(() => {
    return () => {
      const cursor = cursorRef.current;
      if (cursor.timer !== null) clearTimeout(cursor.timer);
    };
  }, []);

  const selectionKey = selectedIds.join(",");
  useEffect(() => {
    const bridge = useTableBridge.getState();
    const singleId = selectedIds.length === 1 ? selectedIds[0] : null;
    if (bridge.activeCell && bridge.activeCell.elementId !== singleId) {
      bridge.setActiveCell(null);
    }
    if (useBoardStore.getState().connection !== "online") return;
    emitSelectionSet(useBoardStore.getState().selectedIds);
  }, [selectionKey, selectedIds]);

  useEffect(() => {
    const bridge = useTableBridge.getState();
    if (bridge.editingCell && bridge.editingCell.elementId !== editingId) {
      bridge.setEditingCell(null);
    }
  }, [editingId]);

  const onPointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (useBoardStore.getState().connection !== "online") return;
    // Cached surface origin (ResizeObserver-driven); no layout read on the pointer hot path.
    const origin = surfaceOrigin();
    const world = screenToWorld(
      useViewportStore.getState(),
      event.clientX - origin.x,
      event.clientY - origin.y,
    );
    const cursor = cursorRef.current;
    const now = performance.now();
    if (now - cursor.last >= CURSOR_THROTTLE_MS) {
      cursor.last = now;
      cursor.pending = null;
      emitCursorMove(world.x, world.y);
      return;
    }
    cursor.pending = world;
    if (cursor.timer !== null) return;
    cursor.timer = setTimeout(
      () => {
        cursor.timer = null;
        cursor.last = performance.now();
        const pending = cursor.pending;
        cursor.pending = null;
        if (pending) emitCursorMove(pending.x, pending.y);
      },
      Math.max(0, CURSOR_THROTTLE_MS - (now - cursor.last)),
    );
  };

  const onDoubleClick = (event: React.MouseEvent<HTMLDivElement>) => {
    if (useUiStore.getState().tool !== "select") return;
    const target = event.target;
    if (!(target instanceof Element)) return;
    const elementId = target.closest<HTMLElement>("[data-element-id]")?.dataset["elementId"];
    if (!elementId) return;
    const store = useBoardStore.getState();
    const element: Element | undefined = store.elements[elementId];
    if (!element) return;
    if (store.role === null || !can(store.role, "element:update") || store.connection !== "online") return;
    if (isElementLockedForAll(element) || (isElementLocked(element) && !can(store.role, "element:lock"))) return;
    const action = doubleClickAction(element, store.focusedId);
    if (action === "focus") {
      store.focusElement(element.id);
      return;
    }
    if (action !== "edit") return;
    if (element.kind === "image" && (!element.data.url || isElementPinned(element))) return;
    if (element.kind === "table") {
      const cellAttr = target.closest<HTMLElement>("[data-table-cell]")?.dataset["tableCell"];
      const parts = cellAttr?.split(",") ?? [];
      const row = Math.max(0, Math.min(element.data.rows - 1, Number(parts[0] ?? 0) || 0));
      const col = Math.max(0, Math.min(element.data.cols - 1, Number(parts[1] ?? 0) || 0));
      const coords = { elementId: element.id, row, col };
      useTableBridge.getState().setActiveCell(coords);
      useTableBridge.getState().setEditingCell(coords);
    }
    store.setSelection([element.id]);
    store.setEditing(element.id);
  };

  const cursor = interaction.panning
    ? "grabbing"
    : interaction.spaceHeld || tool === "hand"
      ? "grab"
      : tool === "select"
        ? "default"
        : "crosshair";

  const textEditing =
    editing && (editing.kind === "sticky" || editing.kind === "text" || editing.kind === "shape") ? editing : null;
  const tableEditing = editing && editing.kind === "table" ? editing : null;
  const editingCell = useTableBridge((s) =>
    tableEditing && s.editingCell?.elementId === tableEditing.id ? s.editingCell : null,
  );
  const tableEditRow = tableEditing
    ? Math.max(0, Math.min(tableEditing.data.rows - 1, editingCell?.row ?? 0))
    : 0;
  const tableEditCol = tableEditing
    ? Math.max(0, Math.min(tableEditing.data.cols - 1, editingCell?.col ?? 0))
    : 0;
  const imageEditing = editing && editing.kind === "image" && editing.data.url ? editing : null;

  return (
    <div
      ref={surfaceRef}
      className="absolute inset-0 overflow-clip bg-canvas select-none"
      onScroll={(event) => {
        if (event.currentTarget.scrollLeft !== 0) event.currentTarget.scrollLeft = 0;
        if (event.currentTarget.scrollTop !== 0) event.currentTarget.scrollTop = 0;
      }}
      style={{
        cursor,
        touchAction: "none",
        ...(background?.color === undefined ? {} : { backgroundColor: background.color }),
      }}
      onPointerDown={interaction.onPointerDown}
      onPointerMove={onPointerMove}
      onDoubleClick={onDoubleClick}
      onContextMenu={(event) => event.preventDefault()}
    >
      {pattern !== null ? (
        <div
          className="pointer-events-none absolute inset-0"
          data-board-pattern={background?.pattern}
          style={pattern}
          aria-hidden
        />
      ) : null}
      <div
        className="absolute left-0 top-0"
        style={{ transform: `translate(${tx}px, ${ty}px) scale(${k})`, transformOrigin: "0 0" }}
      >
        {stack.map((entry) =>
          entry.kind === "element" ? (
            <ElementView key={`el-${entry.element.id}`} element={entry.element} editing={entry.element.id === editingId} />
          ) : (
            <SelectionFrame
              key={`frame-${entry.element.id}`}
              element={entry.element}
              zoom={k}
              withHandles={false}
              onStartResize={interaction.startResize}
            />
          ),
        )}
        {singleSelected &&
        !isElementPinned(singleSelected) &&
        !isElementLockedForAll(singleSelected) &&
        (!isElementLocked(singleSelected) || can(role, "element:lock")) ? (
          <SelectionHandles element={singleSelected} zoom={k} onStartResize={interaction.startResize} onStartArrowEndpoint={interaction.startArrowEndpoint} />
        ) : null}
        {textEditing ? <TextEditor key={textEditing.id} element={textEditing} /> : null}
        {tableEditing ? (
          <TableCellEditor
            key={`${tableEditing.id}:${tableEditRow}:${tableEditCol}`}
            element={tableEditing}
            row={tableEditRow}
            col={tableEditCol}
          />
        ) : null}
        {imageEditing ? <ImageCropOverlay key={imageEditing.id} element={imageEditing} /> : null}
        <UploadPlaceholders />
        <DrawingPreview />
      </div>

      {interaction.marquee ? <MarqueeRect rect={screenRect(interaction.marquee, viewport)} /> : null}
      <GuidesOverlay lines={guideLines} spacings={guideSpacings} pointSnap={guidePointSnap} />
      <TableQuickActions />
      <SelectionToolbar surfaceSize={surfaceSize} />

      {status === "ready" && elements.length === 0 ? (
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center text-sm text-ink-faint">
          Pick a tool and click the canvas
        </div>
      ) : null}
    </div>
  );
}
