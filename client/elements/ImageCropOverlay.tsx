import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { clsx } from "clsx";
import { Check, Circle, Crop, Diamond, RectangleHorizontal, RotateCcw, Square } from "lucide-react";
import { HANDLES, screenToWorld, type Handle, type Rect, type Vec2 } from "@shared/canvas";
import {
  applyCropShapePreset,
  cropRectToElementPatch,
  imageClipPath,
  imageFullWorldRect,
  imageVisibleWorldRect,
  panFullRectBehindCrop,
  resetImageCropPatch,
  resizeCropRect,
} from "@shared/imageCrop";
import type { ImageCropShape, ImageElement } from "@shared/types";
import { useBoardStore } from "@/store/boardStore";
import { surfaceOrigin, useViewportStore } from "@/store/viewportStore";

const HANDLE_CURSOR: Record<Handle, string> = {
  n: "ns-resize",
  s: "ns-resize",
  e: "ew-resize",
  w: "ew-resize",
  ne: "nesw-resize",
  sw: "nesw-resize",
  nw: "nwse-resize",
  se: "nwse-resize",
};

const SHAPE_BUTTONS: readonly { shape: ImageCropShape; label: string; icon: typeof Square }[] = [
  { shape: "rect", label: "Rectangle", icon: RectangleHorizontal },
  { shape: "square", label: "Square (1:1)", icon: Square },
  { shape: "circle", label: "Circle", icon: Circle },
  { shape: "diamond", label: "Diamond", icon: Diamond },
];

export interface ImageCropToolbarProps {
  activeShape: ImageCropShape;
  cropped: boolean;
  cropping: boolean;
  onStartCrop?: () => void;
  onSelectShape: (shape: ImageCropShape) => void;
  onReset: () => void;
  onDone?: () => void;
  className?: string;
}

export function ImageCropToolbar({
  activeShape,
  cropped,
  cropping,
  onStartCrop,
  onSelectShape,
  onReset,
  onDone,
  className,
}: ImageCropToolbarProps) {
  return (
    <div
      data-interactive
      role="toolbar"
      aria-label="Image crop"
      className={clsx(
        "flex items-center gap-0.5 whitespace-nowrap rounded-sm border border-line bg-surface p-0.5 shadow-md",
        className,
      )}
      onPointerDown={(event) => event.stopPropagation()}
      onDoubleClick={(event) => event.stopPropagation()}
    >
      {!cropping && onStartCrop ? (
        <>
          <button
            type="button"
            title="Crop image"
            aria-label="Crop image"
            onMouseDown={(event) => event.preventDefault()}
            onClick={onStartCrop}
            className="inline-flex h-6 cursor-pointer items-center gap-1 rounded-xs px-1.5 text-[11px] font-medium text-ink-soft hover:bg-surface-muted hover:text-ink"
          >
            <Crop size={13} aria-hidden />
            <span>Crop</span>
          </button>
          <span className="mx-0.5 h-4 w-px bg-line" aria-hidden />
        </>
      ) : null}

      {SHAPE_BUTTONS.map(({ shape, label, icon: Icon }) => {
        const active = activeShape === shape;
        return (
          <button
            key={shape}
            type="button"
            title={label}
            aria-label={label}
            aria-pressed={active}
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => onSelectShape(shape)}
            className={clsx(
              "inline-flex h-6 w-6 cursor-pointer items-center justify-center rounded-xs",
              active
                ? "bg-accent-soft text-accent-ink"
                : "text-ink-soft hover:bg-surface-muted hover:text-ink",
            )}
          >
            <Icon size={13} aria-hidden />
          </button>
        );
      })}

      {cropped ? (
        <>
          <span className="mx-0.5 h-4 w-px bg-line" aria-hidden />
          <button
            type="button"
            title="Reset crop"
            aria-label="Reset crop"
            onMouseDown={(event) => event.preventDefault()}
            onClick={onReset}
            className="inline-flex h-6 w-6 cursor-pointer items-center justify-center rounded-xs text-ink-soft hover:bg-surface-muted hover:text-ink"
          >
            <RotateCcw size={13} aria-hidden />
          </button>
        </>
      ) : null}

      {cropping && onDone ? (
        <>
          <span className="mx-0.5 h-4 w-px bg-line" aria-hidden />
          <button
            type="button"
            title="Done cropping"
            aria-label="Done cropping"
            onMouseDown={(event) => event.preventDefault()}
            onClick={onDone}
            className="inline-flex h-6 cursor-pointer items-center gap-1 rounded-xs bg-accent-soft px-1.5 text-[11px] font-medium text-accent-ink hover:opacity-90"
          >
            <Check size={13} aria-hidden />
            <span>Done</span>
          </button>
        </>
      ) : null}
    </div>
  );
}

interface CropDraft {
  full: Rect;
  crop: Rect;
  shape: ImageCropShape;
}

function worldFromPointer(event: { clientX: number; clientY: number }): Vec2 {
  const origin = surfaceOrigin();
  return screenToWorld(useViewportStore.getState(), event.clientX - origin.x, event.clientY - origin.y);
}

export function ImageCropOverlay({ element }: { element: ImageElement }) {
  const zoom = useViewportStore((s) => s.k);
  const patchElement = useBoardStore((s) => s.patchElement);
  const setEditing = useBoardStore((s) => s.setEditing);

  const [draft, setDraft] = useState<CropDraft>(() => ({
    full: imageFullWorldRect(element),
    crop: imageVisibleWorldRect(element),
    shape: element.data.crop?.shape ?? "rect",
  }));
  const [dragging, setDragging] = useState(false);
  const draggingRef = useRef(false);
  const cleanupRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    if (draggingRef.current) return;
    setDraft({
      full: imageFullWorldRect(element),
      crop: imageVisibleWorldRect(element),
      shape: element.data.crop?.shape ?? "rect",
    });
  }, [element]);

  useEffect(() => {
    return () => {
      cleanupRef.current?.();
    };
  }, []);

  const commitDraft = (next: CropDraft, live = false) => {
    patchElement(
      element.id,
      cropRectToElementPatch(next.full, next.crop, next.shape),
      live ? { live: true } : undefined,
    );
  };

  const attachDrag = (
    onMove: (world: Vec2, shiftKey: boolean) => CropDraft,
    onDone: (final: CropDraft) => void,
  ) => {
    cleanupRef.current?.();
    draggingRef.current = true;
    setDragging(true);
    let latest = draft;
    let moved = false;

    const finish = (apply: boolean) => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", cancel);
      cleanupRef.current = null;
      draggingRef.current = false;
      setDragging(false);
      if (apply && moved) onDone(latest);
    };
    const move = (event: PointerEvent) => {
      if (event.buttons === 0) {
        finish(true);
        return;
      }
      moved = true;
      latest = onMove(worldFromPointer(event), event.shiftKey);
      setDraft(latest);
    };
    const up = (event: PointerEvent) => {
      if (moved) {
        latest = onMove(worldFromPointer(event), event.shiftKey);
        setDraft(latest);
      }
      finish(true);
    };
    const cancel = () => finish(false);

    cleanupRef.current = () => finish(false);
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", cancel);
  };

  const startHandleDrag = (event: ReactPointerEvent<HTMLDivElement>, handle: Handle) => {
    event.preventDefault();
    event.stopPropagation();
    const startWorld = worldFromPointer(event);
    const snapshot = draft;
    attachDrag(
      (world, shiftKey) => {
        const keepAspect = snapshot.shape === "square" || shiftKey;
        const nextCrop = resizeCropRect(
          snapshot.full,
          snapshot.crop,
          handle,
          world.x - startWorld.x,
          world.y - startWorld.y,
          { keepAspect, aspect: snapshot.shape === "square" ? 1 : undefined },
        );
        return { ...snapshot, crop: nextCrop };
      },
      (final) => commitDraft(final, false),
    );
  };

  const startPanDrag = (event: ReactPointerEvent<HTMLDivElement>) => {
    event.preventDefault();
    event.stopPropagation();
    const startWorld = worldFromPointer(event);
    const snapshot = draft;
    attachDrag(
      (world) => {
        const nextFull = panFullRectBehindCrop(
          snapshot.full,
          snapshot.crop,
          world.x - startWorld.x,
          world.y - startWorld.y,
        );
        return { ...snapshot, full: nextFull };
      },
      (final) => commitDraft(final, false),
    );
  };

  const selectShape = (shape: ImageCropShape) => {
    const nextCrop = applyCropShapePreset(draft.full, draft.crop, shape);
    const next: CropDraft = { full: draft.full, crop: nextCrop, shape };
    setDraft(next);
    commitDraft(next, false);
  };

  const reset = () => {
    const next: CropDraft = { full: draft.full, crop: draft.full, shape: "rect" };
    setDraft(next);
    patchElement(element.id, resetImageCropPatch(element));
  };

  const { full, crop, shape } = draft;
  const k = Math.max(0.01, zoom);
  const outline = 1.5 / k;
  const handleSize = 9 / k;
  const clipPath = imageClipPath(shape);
  const cropped =
    shape !== "rect" ||
    crop.x - full.x > 0.5 ||
    crop.y - full.y > 0.5 ||
    full.w - crop.w > 0.5 ||
    full.h - crop.h > 0.5;

  return (
    <div
      data-interactive
      data-image-crop-overlay={element.id}
      onPointerDown={(event) => event.stopPropagation()}
      onDoubleClick={(event) => event.stopPropagation()}
    >
      {/* Dimmed full source image bounds */}
      <div
        className="absolute select-none border border-dashed border-ink-muted/60"
        style={{
          left: full.x,
          top: full.y,
          width: full.w,
          height: full.h,
          borderWidth: 1 / k,
          cursor: "grab",
        }}
        onPointerDown={startPanDrag}
      >
        <img
          src={element.data.url}
          alt={element.data.alt}
          draggable={false}
          className="pointer-events-none h-full w-full select-none opacity-35"
        />
      </div>

      {/* Active clipped crop region */}
      <div
        className="absolute overflow-hidden"
        style={{
          left: crop.x,
          top: crop.y,
          width: crop.w,
          height: crop.h,
          clipPath,
          cursor: dragging ? "grabbing" : "move",
        }}
        onPointerDown={startPanDrag}
      >
        <img
          src={element.data.url}
          alt={element.data.alt}
          draggable={false}
          className="pointer-events-none absolute max-w-none select-none"
          style={{
            left: full.x - crop.x,
            top: full.y - crop.y,
            width: full.w,
            height: full.h,
          }}
        />
      </div>

      {/* Crop frame, shape outline, handles, and floating toolbar */}
      <div
        className="pointer-events-none absolute"
        style={{ left: crop.x, top: crop.y, width: crop.w, height: crop.h }}
      >
        <div
          className="pointer-events-none absolute inset-0 border-accent"
          style={{ borderWidth: outline }}
        />

        {shape === "circle" || shape === "diamond" ? (
          <svg
            width="100%"
            height="100%"
            viewBox={`0 0 ${Math.max(1, crop.w)} ${Math.max(1, crop.h)}`}
            preserveAspectRatio="none"
            className="pointer-events-none block overflow-visible text-accent"
          >
            {shape === "circle" ? (
              <ellipse
                cx={crop.w / 2}
                cy={crop.h / 2}
                rx={crop.w / 2}
                ry={crop.h / 2}
                fill="none"
                stroke="currentColor"
                strokeWidth={outline}
              />
            ) : (
              <polygon
                points={`${crop.w / 2},0 ${crop.w},${crop.h / 2} ${crop.w / 2},${crop.h} 0,${crop.h / 2}`}
                fill="none"
                stroke="currentColor"
                strokeWidth={outline}
              />
            )}
          </svg>
        ) : null}

        {HANDLES.map((h) => {
          const hx = h.includes("w") ? 0 : h.includes("e") ? crop.w : crop.w / 2;
          const hy = h.includes("n") ? 0 : h.includes("s") ? crop.h : crop.h / 2;
          return (
            <div
              key={h}
              data-crop-handle={h}
              className="pointer-events-auto absolute rounded-[1px] border-2 border-accent bg-surface shadow-xs"
              style={{
                left: hx - handleSize / 2,
                top: hy - handleSize / 2,
                width: handleSize,
                height: handleSize,
                borderWidth: outline,
                cursor: HANDLE_CURSOR[h],
              }}
              onPointerDown={(event) => startHandleDrag(event, h)}
            />
          );
        })}

        <ImageCropToolbar
          className="pointer-events-auto absolute -top-9 left-0 z-20"
          activeShape={shape}
          cropped={cropped}
          cropping
          onSelectShape={selectShape}
          onReset={reset}
          onDone={() => setEditing(null)}
        />
      </div>
    </div>
  );
}
