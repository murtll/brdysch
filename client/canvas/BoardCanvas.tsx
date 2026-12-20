import { useEffect, useMemo, useRef, type PointerEvent as ReactPointerEvent } from "react";
import { screenToWorld, worldToScreen, type Rect, type Vec2, type Viewport } from "@shared/canvas";
import { CURSOR_THROTTLE_MS } from "@shared/constants";
import { isElementLocked } from "@shared/elements";
import { can } from "@shared/permissions";
import type { Element } from "@shared/types";
import { ElementView } from "@/elements/ElementView";
import { TextEditor } from "@/elements/TextEditor";
import { emitCursorMove, emitSelectionSet } from "@/realtime/socket";
import { selectSortedElements, useBoardStore } from "@/store/boardStore";
import { useUiStore } from "@/store/uiStore";
import { setSurface, surfaceOrigin, useViewportStore } from "@/store/viewportStore";
import { DrawingPreview } from "./DrawingPreview";
import { MarqueeRect } from "./MarqueeRect";
import { stackWithOverlays } from "./overlayOrder";
import { SelectionFrame } from "./SelectionOverlay";
import { usePointerInteraction } from "./usePointerInteraction";
import { useViewportControls } from "./useViewportControls";

function screenRect(rect: Rect, viewport: Viewport): Rect {
  const origin = worldToScreen(viewport, rect.x, rect.y);
  return { x: origin.x, y: origin.y, w: rect.w * viewport.k, h: rect.h * viewport.k };
}

export function BoardCanvas() {
  const surfaceRef = useRef<HTMLDivElement | null>(null);
  const elements = useBoardStore(selectSortedElements);
  const selectedIds = useBoardStore((state) => state.selectedIds);
  const editingId = useBoardStore((state) => state.editingId);
  const status = useBoardStore((state) => state.status);
  const tx = useViewportStore((state) => state.tx);
  const ty = useViewportStore((state) => state.ty);
  const k = useViewportStore((state) => state.k);
  const tool = useUiStore((state) => state.tool);

  const viewport = useMemo<Viewport>(() => ({ tx, ty, k }), [tx, ty, k]);
  const interaction = usePointerInteraction(surfaceRef);
  useViewportControls(surfaceRef);

  // Elements and their selection frames interleaved in paint order so frames never cover elements
  // stacked above them.
  const stack = useMemo(() => stackWithOverlays(elements, selectedIds), [elements, selectedIds]);
  const editing = useMemo(
    () => (editingId ? elements.find((element) => element.id === editingId) : undefined),
    [editingId, elements],
  );

  const cursorRef = useRef<{ last: number; timer: ReturnType<typeof setTimeout> | null; pending: Vec2 | null }>(
    { last: 0, timer: null, pending: null },
  );

  // The canvas is inset by the chrome, so the viewport store measures this element, not the window.
  useEffect(() => {
    const el = surfaceRef.current;
    if (!el) return;
    const measure = () => {
      const rect = el.getBoundingClientRect();
      setSurface({ x: rect.left, y: rect.top, w: rect.width, h: rect.height });
    };
    measure();
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(measure);
    observer?.observe(el);
    window.addEventListener("resize", measure);
    return () => {
      observer?.disconnect();
      window.removeEventListener("resize", measure);
      setSurface(null);
    };
  }, []);

  useEffect(() => {
    return () => {
      const cursor = cursorRef.current;
      if (cursor.timer !== null) clearTimeout(cursor.timer);
    };
  }, []);

  const selectionKey = selectedIds.join(",");
  useEffect(() => {
    if (useBoardStore.getState().connection !== "online") return;
    emitSelectionSet(useBoardStore.getState().selectedIds);
  }, [selectionKey]);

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
    const target = event.target;
    if (!(target instanceof Element)) return;
    const elementId = target.closest<HTMLElement>("[data-element-id]")?.dataset["elementId"];
    if (!elementId) return;
    const store = useBoardStore.getState();
    const element: Element | undefined = store.elements[elementId];
    if (!element || (element.kind !== "sticky" && element.kind !== "text")) return;
    if (store.role === null || !can(store.role, "element:update") || store.connection !== "online") return;
    if (isElementLocked(element) && !can(store.role, "element:lock")) return;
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

  const textEditing = editing && (editing.kind === "sticky" || editing.kind === "text") ? editing : null;

  return (
    <div
      ref={surfaceRef}
      className="absolute inset-0 overflow-hidden bg-slate-50 select-none"
      style={{ cursor, touchAction: "none" }}
      onPointerDown={interaction.onPointerDown}
      onPointerMove={onPointerMove}
      onDoubleClick={onDoubleClick}
      onContextMenu={(event) => event.preventDefault()}
    >
      <div
        ref={interaction.layerRef}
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
              withHandles={selectedIds.length === 1}
              onStartResize={interaction.startResize}
            />
          ),
        )}
        {textEditing ? <TextEditor key={textEditing.id} element={textEditing} /> : null}
        <DrawingPreview />
      </div>

      {interaction.marquee ? <MarqueeRect rect={screenRect(interaction.marquee, viewport)} /> : null}

      {status === "ready" && elements.length === 0 ? (
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center text-sm text-gray-400">
          Pick a tool and click the canvas
        </div>
      ) : null}
    </div>
  );
}
