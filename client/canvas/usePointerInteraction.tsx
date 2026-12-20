import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
  type RefObject,
} from "react";
import {
  normalizePoints,
  normalizeRect,
  rectsIntersect,
  scalePoints,
  scaleRectFromHandle,
  screenToWorld,
  snap,
  type Handle,
  type Rect,
  type Vec2,
} from "@shared/canvas";
import { DRAG_PATCH_MS, GRID_SIZE } from "@shared/constants";
import { MIN_SIZE, isElementLocked } from "@shared/elements";
import { can } from "@shared/permissions";
import type { Element, ElementKind, ElementPatch, Id } from "@shared/types";
import { selectSortedElements, setGestureIds, useBoardStore } from "@/store/boardStore";
import { useGestureStore } from "@/store/gestureStore";
import { useUiStore } from "@/store/uiStore";
import { useViewportStore } from "@/store/viewportStore";

const INTERACTIVE_SELECTOR =
  "input, textarea, select, button, a, label, audio, video, [contenteditable='true'], [data-interactive]";
const CLICK_SLOP_PX = 3;
const DRAW_SAMPLE_PX = 2;
const MIN_ARROW_PX = 8;

export interface DrawPreview {
  kind: "freehand" | "arrow";
  points: number[];
}

export interface PointerInteraction {
  marquee: Rect | null;
  drawing: DrawPreview | null;
  panning: boolean;
  spaceHeld: boolean;
  layerRef: RefObject<HTMLDivElement | null>;
  onPointerDown: (event: ReactPointerEvent<HTMLDivElement>) => void;
  startResize: (event: ReactPointerEvent<HTMLElement>, element: Element, handle: Handle) => void;
}

function roundPoints(points: number[]): number[] {
  return points.map((value) => Math.round(value * 100) / 100);
}

function editableNow(): boolean {
  const board = useBoardStore.getState();
  return board.role !== null && can(board.role, "element:update") && board.connection === "online";
}

export function usePointerInteraction(
  surfaceRef: RefObject<HTMLDivElement | null>,
): PointerInteraction {
  const [marquee, setMarquee] = useState<Rect | null>(null);
  const [drawing, setDrawing] = useState<DrawPreview | null>(null);
  const [panning, setPanning] = useState(false);
  const [spaceHeld, setSpaceHeld] = useState(false);

  const activeRef = useRef<(() => void) | null>(null);
  const layerRef = useRef<HTMLDivElement | null>(null);

  // The dragged nodes are moved imperatively inside rAF; React only sees the final commit.
  const nodeFor = useCallback((id: Id): HTMLElement | null => {
    const layer = layerRef.current;
    if (!layer) return null;
    const escaped = typeof CSS !== "undefined" && CSS.escape ? CSS.escape(id) : id;
    return layer.querySelector<HTMLElement>(`[data-element-root][data-element-id="${escaped}"]`);
  }, []);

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
      setGestureIds([]);
    };
  }, []);

  const localPoint = useCallback(
    (event: { clientX: number; clientY: number }): Vec2 => {
      const rect = surfaceRef.current?.getBoundingClientRect();
      return { x: event.clientX - (rect?.left ?? 0), y: event.clientY - (rect?.top ?? 0) };
    },
    [surfaceRef],
  );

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
    (startWorld: Vec2, startScreen: Vec2, clickTarget: Id | null) => {
      const board = useBoardStore.getState();
      const origin = board.selectedIds
        .map((id) => board.elements[id])
        .filter((element): element is Element => element !== undefined && !element.deleted)
        .map((element) => ({ id: element.id, x: element.x, y: element.y, w: element.w, h: element.h, snapshot: element }));
      if (origin.length === 0) return;
      setGestureIds(origin.map((item) => item.id));
      const nodes = new Map<Id, HTMLElement | null>();
      for (const item of origin) nodes.set(item.id, nodeFor(item.id));
      let moved = false;
      let latest: { world: Vec2; noSnap: boolean } = { world: startWorld, noSnap: false };

      const offsetsAt = (world: Vec2, noSnap: boolean) => {
        const dx = world.x - startWorld.x;
        const dy = world.y - startWorld.y;
        return origin.map((item) => {
          const x = noSnap ? item.x + dx : snap(item.x + dx, GRID_SIZE);
          const y = noSnap ? item.y + dy : snap(item.y + dy, GRID_SIZE);
          return { id: item.id, dx: x - item.x, dy: y - item.y, x, y };
        });
      };

      const applyDom = (world: Vec2, noSnap: boolean): { id: Id; patch: ElementPatch }[] => {
        const offsets = offsetsAt(world, noSnap);
        for (const entry of offsets) {
          const node = nodes.get(entry.id);
          if (node) {
            node.style.willChange = "transform";
            node.style.transform = `translate(${entry.dx}px, ${entry.dy}px)`;
          }
        }
        useGestureStore.getState().update(
          offsets.map((entry) => {
            const item = origin.find((candidate) => candidate.id === entry.id);
            return { id: entry.id, x: entry.x, y: entry.y, w: item?.w ?? 0, h: item?.h ?? 0 };
          }),
        );
        return offsets.map((entry) => ({ id: entry.id, patch: { x: entry.x, y: entry.y } }));
      };

      const clearDom = (final?: { id: Id; patch: ElementPatch }[]) => {
        for (const item of origin) {
          const node = nodes.get(item.id);
          if (!node) continue;
          if (final) {
            const patch = final.find((entry) => entry.id === item.id)?.patch;
            if (patch && patch.x !== undefined && patch.y !== undefined) {
              // Write the final position straight to the node so React's later render is a no-op.
              node.style.left = `${patch.x}px`;
              node.style.top = `${patch.y}px`;
            }
          }
          node.style.transform = "";
          node.style.willChange = "";
        }
      };

      attach(
        (event) => {
          const screen = localPoint(event);
          if (
            !moved &&
            Math.abs(screen.x - startScreen.x) < CLICK_SLOP_PX &&
            Math.abs(screen.y - startScreen.y) < CLICK_SLOP_PX
          ) {
            return;
          }
          if (!moved) useGestureStore.getState().begin([]);
          moved = true;
          latest = { world: worldPoint(event), noSnap: event.altKey };
          if (rafRef.current === null) {
            rafRef.current = requestAnimationFrame(() => {
              rafRef.current = null;
              applyDom(latest.world, latest.noSnap);
            });
          }
          sendThrottled(() => {
            const store = useBoardStore.getState();
            for (const entry of offsetsAt(latest.world, latest.noSnap)) store.gestureUpdate(entry.id, { x: entry.x, y: entry.y });
          });
        },
        (event) => {
          if (!moved) {
            setGestureIds([]);
            if (clickTarget) useBoardStore.getState().setEditing(clickTarget);
            return;
          }
          cancelFrames();
          latest = { world: worldPoint(event), noSnap: event.altKey };
          const patches = applyDom(latest.world, latest.noSnap);
          useGestureStore.getState().end();
          clearDom(patches);
          const store = useBoardStore.getState();
          for (const item of origin) {
            const patch = patches.find((entry) => entry.id === item.id)?.patch;
            if (patch) store.commitGesture(item.id, patch, item.snapshot);
          }
          setGestureIds([]);
        },
        () => {
          cancelFrames();
          clearDom();
          useGestureStore.getState().end();
          setGestureIds([]);
        },
      );
    },
    [attach, cancelFrames, localPoint, nodeFor, sendThrottled, worldPoint],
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
            .filter((element) => rectsIntersect(element, rect))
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
      setDrawing({ kind: "freehand", points: [...points] });
      attach(
        (event) => {
          const world = worldPoint(event);
          const lastX = points[points.length - 2] ?? world.x;
          const lastY = points[points.length - 1] ?? world.y;
          if (Math.hypot(world.x - lastX, world.y - lastY) < DRAW_SAMPLE_PX) return;
          points.push(world.x, world.y);
          setDrawing({ kind: "freehand", points: [...points] });
        },
        () => {
          setDrawing(null);
          if (points.length < 4) return;
          const normalized = normalizePoints(points);
          const store = useBoardStore.getState();
          const id = store.createElementAt(
            "freehand",
            { x: normalized.rect.x, y: normalized.rect.y },
            { points: roundPoints(normalized.points), stroke: useUiStore.getState().drawColor },
          );
          if (id !== "") store.setSelection([id]);
        },
        () => setDrawing(null),
      );
    },
    [attach, worldPoint],
  );

  const startArrow = useCallback(
    (startWorld: Vec2) => {
      let current: Vec2 = { ...startWorld };
      attach(
        (event) => {
          current = worldPoint(event);
          setDrawing({ kind: "arrow", points: [startWorld.x, startWorld.y, current.x, current.y] });
        },
        () => {
          setDrawing(null);
          if (Math.hypot(current.x - startWorld.x, current.y - startWorld.y) < MIN_ARROW_PX) return;
          const left = Math.min(startWorld.x, current.x);
          const top = Math.min(startWorld.y, current.y);
          const points = [startWorld.x - left, startWorld.y - top, current.x - left, current.y - top];
          const store = useBoardStore.getState();
          const id = store.createElementAt(
            "arrow",
            { x: left, y: top },
            { points: roundPoints(points), stroke: useUiStore.getState().drawColor },
          );
          if (id !== "") store.setSelection([id]);
        },
        () => setDrawing(null),
      );
    },
    [attach, worldPoint],
  );

  const startResize = useCallback(
    (event: ReactPointerEvent<HTMLElement>, element: Element, handle: Handle) => {
      event.preventDefault();
      event.stopPropagation();
      if (!editableNow()) return;
      const startWorld = worldPoint(event);
      const start: Rect = { x: element.x, y: element.y, w: element.w, h: element.h };
      const min = MIN_SIZE[element.kind];
      const startPoints =
        element.kind === "arrow" || element.kind === "freehand" ? [...element.data.points] : null;
      const node = nodeFor(element.id);
      let moved = false;
      let latest: { world: Vec2; noSnap: boolean } = { world: startWorld, noSnap: false };
      setGestureIds([element.id]);

      const buildRectAndPatch = (
        world: Vec2,
        noSnap: boolean,
      ): { rect: { x: number; y: number; w: number; h: number }; patch: ElementPatch } => {
        let next = scaleRectFromHandle(start, handle, world.x - startWorld.x, world.y - startWorld.y, min);
        if (!noSnap) {
          next = {
            x: snap(next.x, GRID_SIZE),
            y: snap(next.y, GRID_SIZE),
            w: Math.max(min.w, snap(next.w, GRID_SIZE)),
            h: Math.max(min.h, snap(next.h, GRID_SIZE)),
          };
        }
        const patch: ElementPatch = { x: next.x, y: next.y, w: next.w, h: next.h };
        if (startPoints && start.w > 0 && start.h > 0) {
          patch.data = { points: roundPoints(scalePoints(startPoints, next.w / start.w, next.h / start.h)) };
        }
        return { rect: { x: next.x, y: next.y, w: next.w, h: next.h }, patch };
      };

      const applyDom = (world: Vec2, noSnap: boolean) => {
        const { rect } = buildRectAndPatch(world, noSnap);
        if (node) {
          node.style.left = `${rect.x}px`;
          node.style.top = `${rect.y}px`;
          node.style.width = `${rect.w}px`;
          node.style.height = `${rect.h}px`;
        }
        useGestureStore.getState().update([{ id: element.id, ...rect }]);
        return rect;
      };

      const clearDom = () => {
        if (!node) return;
        node.style.left = "";
        node.style.top = "";
        node.style.width = "";
        node.style.height = "";
      };

      attach(
        (moveEvent) => {
          if (!moved) useGestureStore.getState().begin([]);
          moved = true;
          latest = { world: worldPoint(moveEvent), noSnap: moveEvent.altKey };
          if (rafRef.current === null) {
            rafRef.current = requestAnimationFrame(() => {
              rafRef.current = null;
              applyDom(latest.world, latest.noSnap);
            });
          }
          sendThrottled(() => {
            useBoardStore
              .getState()
              .gestureUpdate(element.id, buildRectAndPatch(latest.world, latest.noSnap).patch);
          });
        },
        (upEvent) => {
          if (!moved) {
            setGestureIds([]);
            return;
          }
          cancelFrames();
          latest = { world: worldPoint(upEvent), noSnap: upEvent.altKey };
          const { patch } = buildRectAndPatch(latest.world, latest.noSnap);
          useGestureStore.getState().end();
          clearDom();
          const store = useBoardStore.getState();
          store.previewPatches([{ id: element.id, patch }]);
          store.commitGesture(element.id, patch, element);
          setGestureIds([]);
        },
        () => {
          cancelFrames();
          clearDom();
          useGestureStore.getState().end();
          setGestureIds([]);
        },
      );
    },
    [attach, cancelFrames, nodeFor, sendThrottled, worldPoint],
  );

  const onPointerDown = useCallback(
    (event: ReactPointerEvent<HTMLDivElement>) => {
      if (event.button !== 0 && event.button !== 1) return;
      const target = event.target;
      if (target instanceof Element && target.closest(INTERACTIVE_SELECTOR)) return;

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

      // Clicking an existing element with a creation tool selected switches back to Select and
      // focuses that element so it can be dragged right away instead of spawning a new shape.
      const hitId = target instanceof Element
        ? (target.closest<HTMLElement>("[data-element-id]")?.dataset["elementId"] ?? null)
        : null;
      const hitElement = hitId ? board.elements[hitId] : undefined;
      const hitHidden = hitElement !== undefined && isElementLocked(hitElement) && !can(board.role, "element:lock");
      if (hitId && hitElement && !hitElement.deleted && !hitHidden && tool !== "select") {
        useUiStore.getState().setTool("select");
        board.setSelection([hitId]);
        if (editableNow()) startMove(world, screen, null);
        return;
      }

      const editable = editableNow();
      if (editable && (tool === "sticky" || tool === "text" || tool === "shape")) {
        const kind: ElementKind = tool;
        const seed = tool === "shape" ? { shape: useUiStore.getState().shapeKind } : undefined;
        const id = board.createElementAt(kind, world, seed);
        if (id === "") return;
        board.setSelection([id]);
        startMove(world, screen, tool === "sticky" || tool === "text" ? id : null);
        return;
      }
      if (editable && tool === "pencil") {
        startDraw(world);
        return;
      }
      if (editable && tool === "arrow") {
        startArrow(world);
        return;
      }

      const elementId = hitId;
      const hit = hitElement;
      const hiddenFromMe = hitHidden;
      if (elementId && hit && !hit.deleted && !hiddenFromMe) {
        if (event.shiftKey) board.toggleSelection(elementId);
        else if (!board.selectedIds.includes(elementId)) board.setSelection([elementId]);
        if (editable && useBoardStore.getState().selectedIds.length > 0) {
          startMove(world, screen, null);
        }
        return;
      }

      if (!event.shiftKey) board.clearSelection();
      startMarquee(world, event.shiftKey);
    },
    [localPoint, spaceHeld, startArrow, startDraw, startMarquee, startMove, startPan],
  );

  return { marquee, drawing, panning, spaceHeld, layerRef, onPointerDown, startResize };
}
