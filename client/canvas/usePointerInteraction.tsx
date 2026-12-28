import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
  type RefObject,
} from "react";
import {
  dragCreateRect,
  normalizePoints,
  normalizeRect,
  rectsIntersect,
  resizeRectFromHandle,
  scalePoints,
  screenToWorld,
  snap,
  worldToScreen,
  type Handle,
  type Rect,
  type Vec2,
} from "@shared/canvas";
import { DRAG_PATCH_MS, GRID_SIZE } from "@shared/constants";
import type { DrawPreviewPayload } from "@shared/socket";
import {
  clampGeometry,
  DEFAULT_SIZE,
  elementIntersectsMarquee,
  MIN_SIZE,
  isElementLocked,
  isElementLockedForAll,
  isElementPinned,
} from "@shared/elements";
import { fitTextBox, shapeMinTextHeight, type TextMeasure } from "@shared/textMeasure";
import { canvasTextMeasure, scaleTextFromVerticalResize } from "@/lib/textSize";
import { can } from "@shared/permissions";
import type { ArrowElement, Element, ElementPatch, Id, Role, TextElement } from "@shared/types";
import { useTableBridge } from "@/elements/tableBridge";
import { selectSortedElements, setGestureIds, useBoardStore } from "@/store/boardStore";
import { useGestureStore, type GestureRect } from "@/store/gestureStore";
import { useGuidesStore } from "@/store/guidesStore";
import { useUiStore } from "@/store/uiStore";
import { surfaceOrigin, useViewportStore, viewportSize } from "@/store/viewportStore";
import { nextPreview, useDrawingStore, type DrawPreview } from "@/store/drawingStore";
import { emitDrawPreview } from "@/realtime/socket";
import { arrowGeometry } from "./arrowGeometry";
import {
  arrowSnapThresholds,
  snapMovedArrowEndpoints,
  snapPointToObjects,
  toArrowSnapTarget,
  type ArrowSnapTarget,
  type PointSnapFeedback,
} from "./arrowSnap";
import { dragOffsets } from "./dragOffsets";
import { guideThreshold, selectionBox, snapToGuides, type GuideRect, type GuideSnap } from "./guides";
import { sampleStroke, strokeEventSamples } from "./strokeSampling";

const INTERACTIVE_SELECTOR =
  "input, textarea, select, button, a, label, audio, video, [contenteditable='true'], [data-interactive]";
const CLICK_SLOP_PX = 4;
const MIN_ARROW_PX = 8;
const SNAP_VIEWPORT_PAD_PX = 160;

export type { DrawPreview };

/** Live strokes are relayed to peers at most this often; the final clear is always sent. */
const PREVIEW_THROTTLE_MS = 50;

interface PreviewBroadcaster {
  push(payload: DrawPreviewPayload): void;
  clear(): void;
}

function makePreviewBroadcaster(): PreviewBroadcaster {
  let lastSentAt = 0;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let pending: DrawPreviewPayload | null = null;
  let active = false;
  const flush = () => {
    timer = null;
    if (!active || pending === null) return;
    lastSentAt = performance.now();
    emitDrawPreview(pending);
    pending = null;
  };
  return {
    push: (payload) => {
      active = true;
      pending = payload;
      const wait = PREVIEW_THROTTLE_MS - (performance.now() - lastSentAt);
      if (wait <= 0) {
        if (timer !== null) clearTimeout(timer);
        flush();
        return;
      }
      if (timer === null) timer = setTimeout(flush, wait);
    },
    clear: () => {
      if (!active) return;
      active = false;
      pending = null;
      if (timer !== null) clearTimeout(timer);
      timer = null;
      emitDrawPreview(null);
    },
  };
}

export interface PointerInteraction {
  marquee: Rect | null;
  panning: boolean;
  spaceHeld: boolean;
  onPointerDown: (event: ReactPointerEvent<HTMLDivElement>) => void;
  startResize: (event: ReactPointerEvent<HTMLElement>, element: Element, handle: Handle) => void;
  startArrowEndpoint: (
    event: ReactPointerEvent<HTMLElement>,
    element: ArrowElement,
    endpoint: "start" | "end",
  ) => void;
}

function roundPoints(points: number[]): number[] {
  return points.map((value) => Math.round(value * 100) / 100);
}

function editableNow(): boolean {
  const board = useBoardStore.getState();
  return board.role !== null && can(board.role, "element:update") && board.connection === "online";
}

function isRectInSnapViewport(rect: Rect): boolean {
  const size = viewportSize();
  if (size.w <= 0 || size.h <= 0) return true;
  const viewport = useViewportStore.getState();
  const origin = worldToScreen(viewport, rect.x, rect.y);
  return rectsIntersect(
    { x: origin.x, y: origin.y, w: rect.w * viewport.k, h: rect.h * viewport.k },
    {
      x: -SNAP_VIEWPORT_PAD_PX,
      y: -SNAP_VIEWPORT_PAD_PX,
      w: size.w + 2 * SNAP_VIEWPORT_PAD_PX,
      h: size.h + 2 * SNAP_VIEWPORT_PAD_PX,
    },
  );
}

function collectArrowSnapTargets(
  elements: Record<Id, Element>,
  role: Role | null,
  excludeIds: ReadonlySet<Id> | Id | null,
): ArrowSnapTarget[] {
  const canSeeLocked = can(role, "element:lock");
  const out: ArrowSnapTarget[] = [];
  for (const element of Object.values(elements)) {
    if (element.deleted) continue;
    if (typeof excludeIds === "string") {
      if (element.id === excludeIds) continue;
    } else if (excludeIds !== null && excludeIds.has(element.id)) {
      continue;
    }
    if (isElementLocked(element) && !canSeeLocked) continue;
    if (!isRectInSnapViewport(element)) continue;
    const target = toArrowSnapTarget(element);
    if (target) out.push(target);
  }
  return out;
}

export function usePointerInteraction(
  _surfaceRef: RefObject<HTMLDivElement | null>,
): PointerInteraction {
  const [marquee, setMarquee] = useState<Rect | null>(null);
  const [panning, setPanning] = useState(false);
  const [spaceHeld, setSpaceHeld] = useState(false);

  const activeRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.code !== "Space" || event.repeat) return;
      const target = event.target;
      if (target instanceof HTMLElement) {
        if (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.isContentEditable) return;
      }
      event.preventDefault();
      setSpaceHeld(true);
    };
    const onKeyUp = (event: KeyboardEvent) => {
      if (event.code === "Space") setSpaceHeld(false);
    };
    const onBlur = () => setSpaceHeld(false);
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("keyup", onKeyUp);
    window.addEventListener("blur", onBlur);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", onKeyUp);
      window.removeEventListener("blur", onBlur);
    };
  }, []);

  useEffect(() => {
    return () => {
      activeRef.current?.();
      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
      const network = networkRef.current;
      if (network.timer !== null) clearTimeout(network.timer);
      useGestureStore.getState().end();
      useDrawingStore.getState().setShapePreview(null);
      useGuidesStore.getState().clear();
      setGestureIds([]);
    };
  }, []);

  // Reads the surface origin cached by BoardCanvas (ResizeObserver + resize), never the DOM, so a
  // pointermove never forces a layout read.
  const localPoint = useCallback((event: { clientX: number; clientY: number }): Vec2 => {
    const origin = surfaceOrigin();
    return { x: event.clientX - origin.x, y: event.clientY - origin.y };
  }, []);

  const worldPoint = useCallback(
    (event: { clientX: number; clientY: number }): Vec2 => {
      const point = localPoint(event);
      return screenToWorld(useViewportStore.getState(), point.x, point.y);
    },
    [localPoint],
  );

  // rAF preview keeps the local drag at display refresh rate; intermediate network patches are
  // throttled to DRAG_PATCH_MS and the final geometry is committed on pointer up.
  const rafRef = useRef<number | null>(null);
  const networkRef = useRef<{
    last: number;
    timer: ReturnType<typeof setTimeout> | null;
    pending: (() => void) | null;
  }>({ last: 0, timer: null, pending: null });

  const cancelFrames = useCallback(() => {
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    const network = networkRef.current;
    if (network.timer !== null) {
      clearTimeout(network.timer);
      network.timer = null;
    }
    network.pending = null;
  }, []);

  const sendThrottled = useCallback((send: () => void) => {
    const network = networkRef.current;
    const now = performance.now();
    if (now - network.last >= DRAG_PATCH_MS) {
      network.last = now;
      network.pending = null;
      send();
      return;
    }
    network.pending = send;
    if (network.timer !== null) return;
    network.timer = setTimeout(
      () => {
        network.timer = null;
        network.last = performance.now();
        const pending = network.pending;
        network.pending = null;
        pending?.();
      },
      Math.max(0, DRAG_PATCH_MS - (now - network.last)),
    );
  }, []);

  // One pointer gesture at a time; window listeners survive the pointer leaving the canvas.
  const attach = useCallback(
    (onMove: (event: PointerEvent) => void, onEnd: (event: PointerEvent) => void, onCancel?: () => void) => {
      activeRef.current?.();
      const finish = (event: PointerEvent | null) => {
        window.removeEventListener("pointermove", move);
        window.removeEventListener("pointerup", finishUp);
        window.removeEventListener("pointercancel", finishCancel);
        activeRef.current = null;
        if (event) onEnd(event);
        else onCancel?.();
      };
      // A release outside the window loses pointerup; `buttons === 0` is the fallback end signal.
      const move = (event: PointerEvent) => {
        if (event.buttons === 0) {
          finish(event);
          return;
        }
        onMove(event);
      };
      const finishUp = (event: PointerEvent) => finish(event);
      const finishCancel = () => finish(null);
      activeRef.current = () => finish(null);
      window.addEventListener("pointermove", move);
      window.addEventListener("pointerup", finishUp);
      window.addEventListener("pointercancel", finishCancel);
    },
    [],
  );

  const startPan = useCallback(
    (startScreen: Vec2) => {
      const start = useViewportStore.getState();
      setPanning(true);
      attach(
        (event) => {
          const point = localPoint(event);
          useViewportStore.getState().set({
            tx: start.tx + (point.x - startScreen.x),
            ty: start.ty + (point.y - startScreen.y),
            k: start.k,
          });
        },
        () => setPanning(false),
        () => setPanning(false),
      );
    },
    [attach, localPoint],
  );

  const startMove = useCallback(
    (startWorld: Vec2, startScreen: Vec2, clickTarget: Id | null, onNoMove?: () => void) => {
      const board = useBoardStore.getState();
      const canLock = can(board.role, "element:lock");
      const origin = board.selectedIds
        .map((id) => board.elements[id])
        .filter(
          (element): element is Element =>
            element !== undefined &&
            !element.deleted &&
            !isElementPinned(element) &&
            !isElementLockedForAll(element) &&
            (!isElementLocked(element) || canLock),
        )
        .map((element) => ({ id: element.id, x: element.x, y: element.y, w: element.w, h: element.h, snapshot: element }));
      if (origin.length === 0) return;
      const movingIds = new Set(origin.map((item) => item.id));
      const targets: GuideRect[] = Object.values(board.elements)
        .filter(
          (element) =>
            !element.deleted &&
            !movingIds.has(element.id) &&
            (canLock || !isElementLocked(element)) &&
            isRectInSnapViewport(element),
        )
        .map((element) => ({ id: element.id, x: element.x, y: element.y, w: element.w, h: element.h }));
      const singleArrow =
        origin.length === 1 && origin[0]?.snapshot.kind === "arrow"
          ? (origin[0].snapshot as ArrowElement)
          : null;
      const arrowTargets = singleArrow ? collectArrowSnapTargets(board.elements, board.role, movingIds) : [];
      setGestureIds(origin.map((item) => item.id));
      const sizeById = new Map(origin.map((item) => [item.id, { w: item.w, h: item.h }]));
      let moved = false;
      let latest: { world: Vec2; noSnap: boolean } = { world: startWorld, noSnap: false };

      // Grid snap first, then smart guides can nudge the delta onto another element's edge/centre or
      // an equal-gap position. For a single line/arrow, endpoints snap to nearby object vertices,
      // side midpoints, or borders first. Alt disables all snapping.
      const computeDrag = (
        world: Vec2,
        noSnap: boolean,
      ): { offsets: ReturnType<typeof dragOffsets>; snap: GuideSnap; pointSnap: PointSnapFeedback | null } => {
        if (!noSnap && singleArrow && arrowTargets.length > 0) {
          const rawDx = world.x - startWorld.x;
          const rawDy = world.y - startWorld.y;
          const pts = singleArrow.data.points;
          const p1 = { x: singleArrow.x + (pts[0] ?? 0) + rawDx, y: singleArrow.y + (pts[1] ?? 0) + rawDy };
          const p2 = { x: singleArrow.x + (pts[2] ?? 0) + rawDx, y: singleArrow.y + (pts[3] ?? 0) + rawDy };
          const arrowSnap = snapMovedArrowEndpoints(
            p1,
            p2,
            arrowTargets,
            arrowSnapThresholds(useViewportStore.getState().k),
          );
          if (arrowSnap) {
            const dx = rawDx + arrowSnap.dx;
            const dy = rawDy + arrowSnap.dy;
            return {
              offsets: [{ id: singleArrow.id, x: singleArrow.x + dx, y: singleArrow.y + dy, dx, dy }],
              snap: { dx: 0, dy: 0, lines: [], spacings: [] },
              pointSnap: arrowSnap.feedback,
            };
          }
        }

        const base = dragOffsets(origin, startWorld, world, noSnap);
        const gridDx = base[0]?.dx ?? 0;
        const gridDy = base[0]?.dy ?? 0;
        let snap: GuideSnap = { dx: 0, dy: 0, lines: [], spacings: [] };
        if (!noSnap && targets.length > 0) {
          const box = selectionBox(origin, gridDx, gridDy);
          snap = snapToGuides({
            box,
            targets,
            threshold: guideThreshold(useViewportStore.getState().k),
          });
        }
        const offsets = base.map((entry) => ({
          ...entry,
          x: entry.x + snap.dx,
          y: entry.y + snap.dy,
          dx: entry.dx + snap.dx,
          dy: entry.dy + snap.dy,
        }));
        return { offsets, snap, pointSnap: null };
      };

      // Both ElementView and SelectionFrame subscribe to gestureStore, so they move in lockstep.
      const pushGesture = (world: Vec2, noSnap: boolean): { id: Id; patch: ElementPatch }[] => {
        const { offsets, snap, pointSnap } = computeDrag(world, noSnap);
        useGestureStore.getState().update(
          offsets.map((entry) => {
            const size = sizeById.get(entry.id);
            return { id: entry.id, x: entry.x, y: entry.y, w: size?.w ?? 0, h: size?.h ?? 0 };
          }),
        );
        useGuidesStore.getState().setGuides(snap.lines, snap.spacings, pointSnap);
        return offsets.map((entry) => ({ id: entry.id, patch: { x: entry.x, y: entry.y } }));
      };

      attach(
        (event) => {
          const screen = localPoint(event);
          if (
            !moved &&
            Math.hypot(screen.x - startScreen.x, screen.y - startScreen.y) < CLICK_SLOP_PX
          ) {
            return;
          }
          moved = true;
          latest = { world: worldPoint(event), noSnap: event.altKey };
          if (rafRef.current === null) {
            rafRef.current = requestAnimationFrame(() => {
              rafRef.current = null;
              pushGesture(latest.world, latest.noSnap);
            });
          }
          sendThrottled(() => {
            const store = useBoardStore.getState();
            for (const entry of computeDrag(latest.world, latest.noSnap).offsets) {
              store.gestureUpdate(entry.id, { x: entry.x, y: entry.y });
            }
          });
        },
        (event) => {
          if (!moved) {
            setGestureIds([]);
            useGuidesStore.getState().clear();
            if (clickTarget) useBoardStore.getState().setEditing(clickTarget);
            onNoMove?.();
            return;
          }
          cancelFrames();
          latest = { world: worldPoint(event), noSnap: event.altKey };
          const { offsets } = computeDrag(latest.world, latest.noSnap);
          const patchById = new Map<Id, ElementPatch>(
            offsets.map((entry) => [entry.id, { x: entry.x, y: entry.y }]),
          );
          const store = useBoardStore.getState();
          // Commit to boardStore before clearing gestureStore so elements never flicker back.
          const commits = origin.flatMap((item) => {
            const patch = patchById.get(item.id);
            return patch ? [{ id: item.id, patch, before: item.snapshot }] : [];
          });
          store.commitGestures(commits);
          useGestureStore.getState().end();
          useGuidesStore.getState().clear();
          setGestureIds([]);
        },
        () => {
          cancelFrames();
          useGestureStore.getState().end();
          useGuidesStore.getState().clear();
          setGestureIds([]);
        },
      );
    },
    [attach, cancelFrames, localPoint, sendThrottled, worldPoint],
  );

  const startCreateShape = useCallback(
    (startWorld: Vec2, startScreen: Vec2) => {
      const shapeKind = useUiStore.getState().shapeKind;
      let dragged = false;
      let latest: { world: Vec2; noSnap: boolean; keepAspect: boolean } = {
        world: startWorld,
        noSnap: false,
        keepAspect: false,
      };

      const computeRect = (world: Vec2, noSnap: boolean, keepAspect: boolean): Rect =>
        dragCreateRect(startWorld, world, {
          keepAspect,
          snapGrid: noSnap ? 0 : GRID_SIZE,
        });

      const schedulePreview = () => {
        if (!dragged || rafRef.current !== null) return;
        rafRef.current = requestAnimationFrame(() => {
          rafRef.current = null;
          const rect = computeRect(latest.world, latest.noSnap, latest.keepAspect);
          useDrawingStore.getState().setShapePreview({ shape: shapeKind, ...rect });
        });
      };

      const onModifierChange = (event: KeyboardEvent) => {
        if (event.key !== "Shift" && event.key !== "Alt") return;
        latest = { ...latest, keepAspect: event.shiftKey, noSnap: event.altKey };
        schedulePreview();
      };
      window.addEventListener("keydown", onModifierChange);
      window.addEventListener("keyup", onModifierChange);
      const cleanupKeys = () => {
        window.removeEventListener("keydown", onModifierChange);
        window.removeEventListener("keyup", onModifierChange);
      };

      attach(
        (event) => {
          const screen = localPoint(event);
          if (!dragged && Math.hypot(screen.x - startScreen.x, screen.y - startScreen.y) < CLICK_SLOP_PX) {
            return;
          }
          dragged = true;
          latest = { world: worldPoint(event), noSnap: event.altKey, keepAspect: event.shiftKey };
          schedulePreview();
        },
        (upEvent) => {
          cleanupKeys();
          cancelFrames();
          useDrawingStore.getState().setShapePreview(null);
          const board = useBoardStore.getState();
          let x: number;
          let y: number;
          let w: number;
          let h: number;
          if (!dragged) {
            // Single click places a default-sized shape centred on the click point.
            w = DEFAULT_SIZE.shape.w;
            h = DEFAULT_SIZE.shape.h;
            x = upEvent.altKey ? startWorld.x - w / 2 : snap(startWorld.x - w / 2, GRID_SIZE);
            y = upEvent.altKey ? startWorld.y - h / 2 : snap(startWorld.y - h / 2, GRID_SIZE);
          } else {
            const rect = computeRect(worldPoint(upEvent), upEvent.altKey, upEvent.shiftKey);
            x = rect.x;
            y = rect.y;
            w = Math.max(MIN_SIZE.shape.w, rect.w);
            h = Math.max(MIN_SIZE.shape.h, rect.h);
          }
          const id = board.createElementAt("shape", { x, y }, { shape: shapeKind }, { w, h });
          if (id !== "") board.setSelection([id]);
          useUiStore.getState().setTool("select");
        },
        () => {
          cleanupKeys();
          cancelFrames();
          useDrawingStore.getState().setShapePreview(null);
        },
      );
    },
    [attach, cancelFrames, localPoint, worldPoint],
  );

  const startMarquee = useCallback(
    (startWorld: Vec2, additive: boolean) => {
      setMarquee({ x: startWorld.x, y: startWorld.y, w: 0, h: 0 });
      attach(
        (event) => {
          const world = worldPoint(event);
          setMarquee(normalizeRect(startWorld.x, startWorld.y, world.x, world.y));
        },
        (event) => {
          const world = worldPoint(event);
          setMarquee(null);
          const rect = normalizeRect(startWorld.x, startWorld.y, world.x, world.y);
          const store = useBoardStore.getState();
          const canSeeLocked = can(store.role, "element:lock");
          const hits = selectSortedElements(store)
            .filter((element) => canSeeLocked || !isElementLocked(element))
            .filter((element) => elementIntersectsMarquee(element, rect, canSeeLocked))
            .map((element) => element.id);
          if (additive) {
            const merged = [...new Set([...store.selectedIds, ...hits])];
            store.setSelection(merged);
          } else {
            store.setSelection(hits);
          }
        },
        () => setMarquee(null),
      );
    },
    [attach, worldPoint],
  );

  const startDraw = useCallback(
    (startWorld: Vec2) => {
      const points: number[] = [startWorld.x, startWorld.y];
      useDrawingStore.getState().setPreview(nextPreview("freehand", points));
      const viewport = useViewportStore.getState();
      const surface = surfaceOrigin();
      const toWorld = (sample: { clientX: number; clientY: number }): Vec2 =>
        screenToWorld(viewport, sample.clientX - surface.x, sample.clientY - surface.y);
      const peers = makePreviewBroadcaster();
      const broadcast = () => {
        const ui = useUiStore.getState();
        peers.push({
          kind: "freehand",
          points: [...points],
          stroke: ui.drawColor,
          strokeWidth: ui.drawStrokeWidth,
          strokeDash: ui.drawStrokeDash,
        });
      };
      broadcast();
      attach(
        (event) => {
          // Coalesced samples keep fast strokes smooth; the preview only re-renders the polyline.
          const added = sampleStroke(points, strokeEventSamples(event), toWorld, viewport.k);
          if (added > 0) {
            useDrawingStore.getState().setPreview(nextPreview("freehand", points));
            broadcast();
          }
        },
        () => {
          useDrawingStore.getState().setPreview(null);
          peers.clear();
          if (points.length < 4) return;
          const normalized = normalizePoints(points);
          const store = useBoardStore.getState();
          const ui = useUiStore.getState();
          store.createElementAt(
            "freehand",
            { x: normalized.rect.x, y: normalized.rect.y },
            {
              points: roundPoints(normalized.points),
              stroke: ui.drawColor,
              strokeWidth: ui.drawStrokeWidth,
              strokeDash: ui.drawStrokeDash,
            },
          );
        },
        () => {
          useDrawingStore.getState().setPreview(null);
          peers.clear();
        },
      );
    },
    [attach],
  );

  const startArrow = useCallback(
    (startWorld: Vec2, noSnap = false) => {
      const board = useBoardStore.getState();
      const snapTargets = collectArrowSnapTargets(board.elements, board.role, null);
      const snapPoint = (raw: Vec2, altKey: boolean) =>
        altKey || snapTargets.length === 0
          ? null
          : snapPointToObjects(raw, snapTargets, arrowSnapThresholds(useViewportStore.getState().k));

      const startSnap = snapPoint(startWorld, noSnap);
      const originPoint = startSnap?.snapped ? startSnap.point : startWorld;
      let current: Vec2 = { ...originPoint };
      const points: number[] = [originPoint.x, originPoint.y, current.x, current.y];
      useDrawingStore.getState().setPreview(nextPreview("arrow", points));
      useGuidesStore.getState().setGuides([], [], startSnap?.feedback ?? null);

      const peers = makePreviewBroadcaster();
      const broadcast = () => {
        const ui = useUiStore.getState();
        peers.push({
          kind: "arrow",
          points: [...points],
          stroke: ui.drawColor,
          strokeWidth: ui.drawStrokeWidth,
          strokeDash: ui.drawStrokeDash,
          arrowhead: ui.arrowKind,
        });
      };
      broadcast();
      attach(
        (event) => {
          const raw = worldPoint(event);
          const endSnap = snapPoint(raw, event.altKey);
          current = endSnap?.snapped ? endSnap.point : raw;
          points[2] = current.x;
          points[3] = current.y;
          useDrawingStore.getState().setPreview(nextPreview("arrow", points));
          useGuidesStore.getState().setGuides([], [], endSnap?.feedback ?? null);
          broadcast();
        },
        (upEvent) => {
          const raw = worldPoint(upEvent);
          const endSnap = snapPoint(raw, upEvent.altKey);
          current = endSnap?.snapped ? endSnap.point : raw;
          useDrawingStore.getState().setPreview(null);
          useGuidesStore.getState().clear();
          peers.clear();
          if (Math.hypot(current.x - originPoint.x, current.y - originPoint.y) < MIN_ARROW_PX) {
            const store = useBoardStore.getState();
            if (store.selectedIds.length > 0) store.clearSelection();
            else useUiStore.getState().setTool("select");
            return;
          }
          const geometry = arrowGeometry(originPoint, current);
          const store = useBoardStore.getState();
          const ui = useUiStore.getState();
          const id = store.createElementAt(
            "arrow",
            { x: geometry.x, y: geometry.y },
            {
              points: roundPoints(geometry.points),
              stroke: ui.drawColor,
              strokeWidth: ui.drawStrokeWidth,
              strokeDash: ui.drawStrokeDash,
              arrowhead: ui.arrowKind,
            },
          );
          if (id !== "") store.setSelection([id]);
        },
        () => {
          useDrawingStore.getState().setPreview(null);
          useGuidesStore.getState().clear();
          peers.clear();
        },
      );
    },
    [attach, worldPoint],
  );

  const startArrowEndpoint = useCallback(
    (event: ReactPointerEvent<HTMLElement>, element: ArrowElement, endpoint: "start" | "end") => {
      event.preventDefault();
      event.stopPropagation();
      const boardState = useBoardStore.getState();
      if (
        !editableNow() ||
        isElementPinned(element) ||
        isElementLockedForAll(element) ||
        (isElementLocked(element) && !can(boardState.role, "element:lock"))
      ) {
        return;
      }

      const [x1 = 0, y1 = 0, x2 = 0, y2 = 0] = element.data.points;
      const fixedWorld: Vec2 =
        endpoint === "start" ? { x: element.x + x2, y: element.y + y2 } : { x: element.x + x1, y: element.y + y1 };
      const snapTargets = collectArrowSnapTargets(boardState.elements, boardState.role, element.id);
      const startWorld = worldPoint(event);
      let moved = false;
      let latest: { world: Vec2; noSnap: boolean } = { world: startWorld, noSnap: event.altKey };
      setGestureIds([element.id]);

      const buildGestureAndPatch = (
        world: Vec2,
        noSnap: boolean,
      ): { gesture: GestureRect; patch: ElementPatch; pointSnap: PointSnapFeedback | null } => {
        const snapHit =
          noSnap || snapTargets.length === 0
            ? null
            : snapPointToObjects(world, snapTargets, arrowSnapThresholds(useViewportStore.getState().k));
        const movingWorld = snapHit?.snapped ? snapHit.point : world;
        const startPt = endpoint === "start" ? movingWorld : fixedWorld;
        const endPt = endpoint === "start" ? fixedWorld : movingWorld;
        const geom = arrowGeometry(startPt, endPt);
        const clamped = clampGeometry("arrow", geom);
        const points = roundPoints(geom.points);
        return {
          gesture: { id: element.id, x: clamped.x, y: clamped.y, w: clamped.w, h: clamped.h, points },
          patch: { x: clamped.x, y: clamped.y, w: clamped.w, h: clamped.h, data: { points } },
          pointSnap: snapHit?.feedback ?? null,
        };
      };

      const scheduleUpdate = () => {
        if (!moved || rafRef.current !== null) return;
        rafRef.current = requestAnimationFrame(() => {
          rafRef.current = null;
          const { gesture, pointSnap } = buildGestureAndPatch(latest.world, latest.noSnap);
          useGestureStore.getState().update([gesture]);
          useGuidesStore.getState().setGuides([], [], pointSnap);
        });
      };

      attach(
        (moveEvent) => {
          moved = true;
          latest = { world: worldPoint(moveEvent), noSnap: moveEvent.altKey };
          scheduleUpdate();
          sendThrottled(() => {
            useBoardStore
              .getState()
              .gestureUpdate(element.id, buildGestureAndPatch(latest.world, latest.noSnap).patch);
          });
        },
        (upEvent) => {
          if (!moved) {
            setGestureIds([]);
            useGuidesStore.getState().clear();
            return;
          }
          cancelFrames();
          latest = { world: worldPoint(upEvent), noSnap: upEvent.altKey };
          const { patch } = buildGestureAndPatch(latest.world, latest.noSnap);
          useBoardStore.getState().commitGesture(element.id, patch, element);
          useGestureStore.getState().end();
          useGuidesStore.getState().clear();
          setGestureIds([]);
        },
        () => {
          cancelFrames();
          useGestureStore.getState().end();
          useGuidesStore.getState().clear();
          setGestureIds([]);
        },
      );
    },
    [attach, cancelFrames, sendThrottled, worldPoint],
  );

  const startResize = useCallback(
    (event: ReactPointerEvent<HTMLElement>, element: Element, handle: Handle) => {
      event.preventDefault();
      event.stopPropagation();
      const boardState = useBoardStore.getState();
      if (
        !editableNow() ||
        isElementPinned(element) ||
        isElementLockedForAll(element) ||
        (isElementLocked(element) && !can(boardState.role, "element:lock"))
      ) {
        return;
      }
      // Text height is always auto-fit: e/w wrap width, n/s scale fontSize.
      if (element.kind === "text" && handle !== "n" && handle !== "s" && handle !== "e" && handle !== "w") return;
      const startWorld = worldPoint(event);
      const start: Rect = { x: element.x, y: element.y, w: element.w, h: element.h };
      const min = MIN_SIZE[element.kind];
      const startPoints =
        element.kind === "arrow" || element.kind === "freehand" ? [...element.data.points] : null;
      let moved = false;
      let latest: { world: Vec2; noSnap: boolean; keepAspect: boolean } = {
        world: startWorld,
        noSnap: event.altKey,
        keepAspect: event.shiftKey,
      };
      setGestureIds([element.id]);

      const measure: TextMeasure | undefined =
        element.kind === "text" || element.kind === "shape" ? canvasTextMeasure() : undefined;

      const fitTextHeight = (textElement: TextElement, width: number): number => {
        if (!measure) return textElement.h;
        const size = fitTextBox(
          {
            text: textElement.data.text,
            marks: textElement.data.marks,
            lists: textElement.data.lists,
            fontSize: textElement.data.fontSize,
            lineHeight: textElement.data.lineHeight,
            fontFamily: textElement.data.fontFamily,
            nowrap: false,
            w: width,
            h: textElement.h,
          },
          measure,
          MIN_SIZE.text,
        );
        return size.h;
      };

      const buildRectAndPatch = (
        world: Vec2,
        noSnap: boolean,
        keepAspect: boolean,
      ): { gesture: GestureRect; patch: ElementPatch } => {
        if (element.kind === "text" && (handle === "n" || handle === "s")) {
          const scaled = scaleTextFromVerticalResize(element, handle, world.y - startWorld.y, measure);
          const textPatch: ElementPatch = {
            x: scaled.x,
            y: scaled.y,
            w: scaled.w,
            h: scaled.h,
            data: { fontSize: scaled.fontSize },
          };
          return {
            gesture: {
              id: element.id,
              x: scaled.x,
              y: scaled.y,
              w: scaled.w,
              h: scaled.h,
              data: { fontSize: scaled.fontSize },
            },
            patch: textPatch,
          };
        }
        const next = resizeRectFromHandle(
          start,
          handle,
          world.x - startWorld.x,
          world.y - startWorld.y,
          min,
          { keepAspect, snapGrid: noSnap ? 0 : GRID_SIZE },
        );
        if (element.kind === "text") {
          // Pin the width (nowrap: false) so text wraps inside it; height stays auto.
          const h = fitTextHeight(element, next.w);
          const textPatch: ElementPatch = {
            x: next.x,
            y: next.y,
            w: next.w,
            h,
            data: { nowrap: false },
          };
          return {
            gesture: { id: element.id, x: next.x, y: next.y, w: next.w, h, data: { nowrap: false } },
            patch: textPatch,
          };
        }
        if (element.kind === "shape" && measure && (element.data.text ?? "").length > 0) {
          const minTextH = shapeMinTextHeight(
            {
              shape: element.data.shape,
              w: next.w,
              h: next.h,
              strokeWidth: element.data.strokeWidth,
              text: element.data.text ?? "",
              marks: element.data.marks,
              lists: element.data.lists,
              fontSize: element.data.fontSize,
              lineHeight: element.data.lineHeight,
              fontFamily: element.data.fontFamily,
            },
            measure,
          );
          if (next.h < minTextH) {
            if (handle.includes("n")) next.y = start.y + start.h - minTextH;
            next.h = minTextH;
          }
        }
        const patch: ElementPatch = { x: next.x, y: next.y, w: next.w, h: next.h };
        let scaledPoints: number[] | undefined;
        if (startPoints && start.w > 0 && start.h > 0) {
          scaledPoints = roundPoints(scalePoints(startPoints, next.w / start.w, next.h / start.h));
          patch.data = { points: scaledPoints };
        }
        return {
          gesture: {
            id: element.id,
            x: next.x,
            y: next.y,
            w: next.w,
            h: next.h,
            ...(scaledPoints ? { points: scaledPoints } : {}),
          },
          patch,
        };
      };

      const scheduleResize = () => {
        if (!moved || rafRef.current !== null) return;
        rafRef.current = requestAnimationFrame(() => {
          rafRef.current = null;
          const { gesture } = buildRectAndPatch(latest.world, latest.noSnap, latest.keepAspect);
          useGestureStore.getState().update([gesture]);
        });
      };

      const onModifierChange = (keyEvent: KeyboardEvent) => {
        if (keyEvent.key !== "Shift" && keyEvent.key !== "Alt") return;
        latest = { ...latest, keepAspect: keyEvent.shiftKey, noSnap: keyEvent.altKey };
        scheduleResize();
      };
      window.addEventListener("keydown", onModifierChange);
      window.addEventListener("keyup", onModifierChange);
      const cleanupKeys = () => {
        window.removeEventListener("keydown", onModifierChange);
        window.removeEventListener("keyup", onModifierChange);
      };

      attach(
        (moveEvent) => {
          moved = true;
          latest = { world: worldPoint(moveEvent), noSnap: moveEvent.altKey, keepAspect: moveEvent.shiftKey };
          scheduleResize();
          sendThrottled(() => {
            useBoardStore
              .getState()
              .gestureUpdate(
                element.id,
                buildRectAndPatch(latest.world, latest.noSnap, latest.keepAspect).patch,
              );
          });
        },
        (upEvent) => {
          cleanupKeys();
          if (!moved) {
            setGestureIds([]);
            return;
          }
          cancelFrames();
          latest = { world: worldPoint(upEvent), noSnap: upEvent.altKey, keepAspect: upEvent.shiftKey };
          const { patch } = buildRectAndPatch(latest.world, latest.noSnap, latest.keepAspect);
          const store = useBoardStore.getState();
          // Commit to boardStore before clearing gestureStore so ElementView and SelectionFrame stay locked.
          store.commitGesture(element.id, patch, element);
          useGestureStore.getState().end();
          setGestureIds([]);
        },
        () => {
          cleanupKeys();
          cancelFrames();
          useGestureStore.getState().end();
          setGestureIds([]);
        },
      );
    },
    [attach, cancelFrames, sendThrottled, worldPoint],
  );

  const onPointerDown = useCallback(
    (event: ReactPointerEvent<HTMLDivElement>) => {
      if (event.button !== 0 && event.button !== 1) return;
      const target = event.target;
      if (target instanceof Element && target.closest(INTERACTIVE_SELECTOR)) return;

      const boardBeforeBlur = useBoardStore.getState();
      const prevEditingId = boardBeforeBlur.editingId;
      const clickedElementId = target instanceof Element
        ? (target.closest<HTMLElement>("[data-element-id]")?.dataset["elementId"] ?? null)
        : null;
      const cellAttr = target instanceof Element
        ? (target.closest<HTMLElement>("[data-table-cell]")?.dataset["tableCell"] ?? null)
        : null;
      const clickedCell = (() => {
        if (!clickedElementId || !cellAttr) return null;
        const [rStr, cStr] = cellAttr.split(",");
        const row = Number(rStr);
        const col = Number(cStr);
        if (!Number.isInteger(row) || !Number.isInteger(col)) return null;
        return { elementId: clickedElementId, row, col };
      })();
      const wasEditingThisTable =
        clickedElementId !== null &&
        boardBeforeBlur.editingId === clickedElementId &&
        boardBeforeBlur.elements[clickedElementId]?.kind === "table" &&
        clickedCell !== null;
      // preventDefault below stops the browser from moving focus, so an editor/input that is still
      // focused would never blur and commit; blur it explicitly before handling the click.
      const active = document.activeElement;
      if (active instanceof HTMLElement && active !== document.body) active.blur();

      event.preventDefault();
      const board = useBoardStore.getState();
      const screen = localPoint(event);
      const world = screenToWorld(useViewportStore.getState(), screen.x, screen.y);
      const tool = useUiStore.getState().tool;

      if (event.button === 1 || spaceHeld || tool === "hand") {
        startPan(screen);
        return;
      }

      const editable = editableNow();
      // Creation tools always place on top of existing shapes/elements rather than activating them.
      if (editable && tool === "shape") {
        startCreateShape(world, screen);
        return;
      }
      if (editable && (tool === "sticky" || tool === "text")) {
        const id = board.createElementAt(tool, world);
        if (id === "") return;
        board.setSelection([id]);
        useUiStore.getState().setTool("select");
        startMove(world, screen, id);
        return;
      }
      if (editable && tool === "pencil") {
        if (board.selectedIds.length > 0) board.clearSelection();
        startDraw(world);
        return;
      }
      if (editable && tool === "arrow") {
        startArrow(world, event.altKey);
        return;
      }

      const elementId = target instanceof Element
        ? (target.closest<HTMLElement>("[data-element-id]")?.dataset["elementId"] ?? null)
        : null;
      const hit = elementId ? board.elements[elementId] : undefined;
      const hiddenFromMe = hit !== undefined && isElementLocked(hit) && !can(board.role, "element:lock");
      if (elementId && hit && !hit.deleted && !hiddenFromMe) {
        if (wasEditingThisTable && editable && clickedCell) {
          useTableBridge.getState().setActiveCell(clickedCell);
          useTableBridge.getState().setEditingCell(clickedCell);
          board.setSelection([elementId]);
          board.setEditing(elementId);
          return;
        }
        const alreadySingleSelectedTable =
          hit.kind === "table" &&
          !event.shiftKey &&
          board.selectedIds.length === 1 &&
          board.selectedIds[0] === elementId;
        if (board.editingId !== null && board.editingId !== elementId) board.setEditing(null);
        if (event.shiftKey) board.toggleSelection(elementId);
        else if (!board.selectedIds.includes(elementId)) board.setSelection([elementId]);
        if (editable && useBoardStore.getState().selectedIds.length > 0) {
          startMove(
            world,
            screen,
            null,
            alreadySingleSelectedTable && clickedCell
              ? () => useTableBridge.getState().setActiveCell(clickedCell)
              : undefined,
          );
        } else if (alreadySingleSelectedTable && clickedCell) {
          useTableBridge.getState().setActiveCell(clickedCell);
        }
        return;
      }

      if (board.editingId !== null) board.setEditing(null);
      const prevEditing = prevEditingId ? board.elements[prevEditingId] : undefined;
      if (
        prevEditing &&
        !prevEditing.deleted &&
        (prevEditing.kind === "text" || prevEditing.kind === "sticky" || prevEditing.kind === "shape") &&
        editable &&
        !event.shiftKey &&
        !isElementPinned(prevEditing) &&
        !isElementLockedForAll(prevEditing) &&
        (!isElementLocked(prevEditing) || can(board.role, "element:lock"))
      ) {
        board.setSelection([prevEditing.id]);
        startMove(world, screen, null, () => useBoardStore.getState().clearSelection());
        return;
      }
      if (!event.shiftKey) board.clearSelection();
      startMarquee(world, event.shiftKey);
    },
    [localPoint, spaceHeld, startArrow, startCreateShape, startDraw, startMarquee, startMove, startPan],
  );

  return { marquee, panning, spaceHeld, onPointerDown, startResize, startArrowEndpoint };
}
