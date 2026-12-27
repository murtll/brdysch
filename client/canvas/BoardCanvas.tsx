import { useEffect, useMemo, useRef, type PointerEvent as ReactPointerEvent } from "react";
import { patternStyle } from "@shared/background";
import { screenToWorld, worldToScreen, type Rect, type Vec2, type Viewport } from "@shared/canvas";
import { CURSOR_THROTTLE_MS } from "@shared/constants";
import { isElementLocked, isElementLockedForAll, isElementPinned } from "@shared/elements";
import { can } from "@shared/permissions";
import {
  hasWholeTextList,
  hasWholeTextStyle,
  readRichText,
  stripColorMarks,
  toggleWholeTextList,
  toggleWholeTextStyle,
  type TextStyle,
} from "@shared/richtext";
import { applyImageCropShapePatch, isImageCropped, resetImageCropPatch } from "@shared/imageCrop";
import type { Element, ImageElement, ShapeElement, StickyElement, TextElement } from "@shared/types";
import { ElementView } from "@/elements/ElementView";
import { ImageCropOverlay, ImageCropToolbar } from "@/elements/ImageCropOverlay";
import { TextEditor } from "@/elements/TextEditor";
import { TextFormatToolbar } from "@/elements/TextFormatToolbar";
import { emitCursorMove, emitSelectionSet } from "@/realtime/socket";
import { selectSortedElements, useBoardStore } from "@/store/boardStore";
import { useGestureStore } from "@/store/gestureStore";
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

function SelectedTextToolbar({ element }: { element: StickyElement | TextElement | ShapeElement }) {
  const dragging = useGestureStore((s) => s.rects !== null);
  const patchElement = useBoardStore((s) => s.patchElement);
  if (dragging) return null;

  const rich = readRichText(element.data);
  const activeStyles: Record<TextStyle, boolean> = {
    bold: hasWholeTextStyle(rich, "bold"),
    italic: hasWholeTextStyle(rich, "italic"),
    underline: hasWholeTextStyle(rich, "underline"),
    strike: hasWholeTextStyle(rich, "strike"),
  };
  const activeLists = {
    bullet: hasWholeTextList(rich, "bullet"),
    ordered: hasWholeTextList(rich, "ordered"),
  };
  const baseColor = element.kind === "text" ? element.data.color : (element.data.textColor ?? "#111827");
  const fontSize = element.kind === "text" ? element.data.fontSize : (element.data.fontSize ?? 16);
  const align =
    element.kind === "shape"
      ? (element.data.align ?? "center")
      : element.kind === "sticky"
        ? (element.data.align ?? "left")
        : element.data.align;
  const lineHeight = element.kind === "sticky" ? (element.data.lineHeight ?? 1.375) : (element.data.lineHeight ?? 1.35);

  return (
    <div
      className="pointer-events-none absolute"
      style={{ left: element.x, top: element.y, width: element.w, height: element.h }}
    >
      <TextFormatToolbar
        className="pointer-events-auto absolute -top-9 left-0 z-10"
        activeStyles={activeStyles}
        activeLists={activeLists}
        color={baseColor}
        fontFamily={element.data.fontFamily}
        onFont={(fontFamily) => patchElement(element.id, { data: { fontFamily } })}
        fontSize={fontSize}
        onFontSize={(nextSize) => patchElement(element.id, { data: { fontSize: nextSize } })}
        align={align}
        onAlign={(nextAlign) => patchElement(element.id, { data: { align: nextAlign } })}
        lineHeight={lineHeight}
        onLineHeight={(nextLineHeight) => patchElement(element.id, { data: { lineHeight: nextLineHeight } })}
        onList={(listType) => {
          const next = toggleWholeTextList(rich, listType);
          patchElement(element.id, { data: { text: next.text, marks: next.marks, lists: next.lists ?? [] } });
        }}
        onStyle={(style) => {
          const next = toggleWholeTextStyle(rich, style);
          patchElement(element.id, { data: { text: next.text, marks: next.marks } });
        }}
        onColor={(color, commit) => {
          const marks = stripColorMarks(rich);
          const data = element.kind === "text" ? { color, marks } : { textColor: color, marks };
          patchElement(element.id, { data }, commit ? undefined : { live: true });
        }}
      />
    </div>
  );
}

function SelectedImageToolbar({ element }: { element: ImageElement }) {
  const dragging = useGestureStore((s) => s.rects !== null);
  const patchElement = useBoardStore((s) => s.patchElement);
  const setEditing = useBoardStore((s) => s.setEditing);
  if (dragging) return null;

  const activeShape = element.data.crop?.shape ?? "rect";
  const cropped = isImageCropped(element.data.crop);

  return (
    <div
      className="pointer-events-none absolute"
      style={{ left: element.x, top: element.y, width: element.w, height: element.h }}
    >
      <ImageCropToolbar
        className="pointer-events-auto absolute -top-9 left-0 z-10"
        activeShape={activeShape}
        cropped={cropped}
        cropping={false}
        onStartCrop={() => setEditing(element.id)}
        onSelectShape={(shape) => patchElement(element.id, applyImageCropShapePatch(element, shape))}
        onReset={() => patchElement(element.id, resetImageCropPatch(element))}
      />
    </div>
  );
}

export function BoardCanvas() {
  const surfaceRef = useRef<HTMLDivElement | null>(null);
  const elements = useBoardStore(selectSortedElements);
  const selectedIds = useBoardStore((state) => state.selectedIds);
  const editingId = useBoardStore((state) => state.editingId);
  const role = useBoardStore((state) => state.role);
  const connection = useBoardStore((state) => state.connection);
  const status = useBoardStore((state) => state.status);
  const tx = useViewportStore((state) => state.tx);
  const ty = useViewportStore((state) => state.ty);
  const k = useViewportStore((state) => state.k);
  const tool = useUiStore((state) => state.tool);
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
  const selectedImage = useMemo(() => {
    if (selectedIds.length !== 1 || role === null || connection !== "online" || !can(role, "element:update")) {
      return null;
    }
    const id = selectedIds[0];
    if (!id || id === editingId) return null;
    const found = elements.find((element) => element.id === id);
    if (!found || found.kind !== "image" || !found.data.url) return null;
    if (isElementPinned(found) || isElementLockedForAll(found) || (isElementLocked(found) && !can(role, "element:lock"))) {
      return null;
    }
    return found;
  }, [connection, editingId, elements, role, selectedIds]);

  const selectedText = useMemo(() => {
    if (selectedIds.length !== 1 || role === null || connection !== "online" || !can(role, "element:update")) {
      return null;
    }
    const id = selectedIds[0];
    if (!id || id === editingId) return null;
    const found = elements.find((element) => element.id === id);
    if (
      !found ||
      (found.kind !== "sticky" &&
        found.kind !== "text" &&
        !(found.kind === "shape" && (found.data.text ?? "").length > 0))
    ) {
      return null;
    }
    if (isElementLockedForAll(found) || (isElementLocked(found) && !can(role, "element:lock"))) return null;
    return found;
  }, [connection, editingId, elements, role, selectedIds]);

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
  const imageEditing = editing && editing.kind === "image" && editing.data.url ? editing : null;

  return (
    <div
      ref={surfaceRef}
      className="absolute inset-0 overflow-hidden bg-canvas select-none"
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
        {selectedText ? <SelectedTextToolbar element={selectedText} /> : null}
        {selectedImage ? <SelectedImageToolbar element={selectedImage} /> : null}
        {textEditing ? <TextEditor key={textEditing.id} element={textEditing} /> : null}
        {imageEditing ? <ImageCropOverlay key={imageEditing.id} element={imageEditing} /> : null}
        <UploadPlaceholders />
        <DrawingPreview />
      </div>

      {interaction.marquee ? <MarqueeRect rect={screenRect(interaction.marquee, viewport)} /> : null}
      <GuidesOverlay lines={guideLines} spacings={guideSpacings} pointSnap={guidePointSnap} />

      {status === "ready" && elements.length === 0 ? (
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center text-sm text-ink-faint">
          Pick a tool and click the canvas
        </div>
      ) : null}
    </div>
  );
}
