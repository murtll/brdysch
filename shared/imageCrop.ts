// Pure image crop geometry, shape mask helpers, and normalised crop <-> world rect conversion.

import type { Handle, Rect } from "./canvas";
import { MIN_SIZE } from "./elements";
import type { ElementPatch, ImageCrop, ImageCropShape, ImageElement } from "./types";

export const IMAGE_CROP_SHAPES: readonly ImageCropShape[] = ["rect", "square", "circle", "diamond"];

export function isImageCropShape(value: unknown): value is ImageCropShape {
  return value === "rect" || value === "square" || value === "circle" || value === "diamond";
}

export function isImageCropped(crop?: ImageCrop): boolean {
  if (!crop) return false;
  if (crop.shape !== undefined && crop.shape !== "rect") return true;
  return crop.x > 0.0005 || crop.y > 0.0005 || crop.width < 0.9995 || crop.height < 0.9995;
}

export function imageClipPath(shape?: ImageCropShape): string | undefined {
  switch (shape) {
    case "circle":
      return "ellipse(50% 50% at 50% 50%)";
    case "diamond":
      return "polygon(50% 0%, 100% 50%, 50% 100%, 0% 50%)";
    default:
      return undefined;
  }
}

function clamp(value: number, min: number, max: number): number {
  if (max < min) return min;
  return Math.max(min, Math.min(max, value));
}

function round4(value: number): number {
  return Math.round(value * 10000) / 10000;
}

/** World-space bounds of the full source image behind an image element. */
export function imageFullWorldRect(element: Pick<ImageElement, "x" | "y" | "w" | "h" | "data">): Rect {
  const { naturalW, naturalH, crop } = element.data;
  if (crop && crop.width > 0 && crop.height > 0 && isImageCropped(crop)) {
    const w = element.w / Math.max(0.001, crop.width);
    const h = element.h / Math.max(0.001, crop.height);
    return {
      x: element.x - crop.x * w,
      y: element.y - crop.y * h,
      w,
      h,
    };
  }
  if (naturalW > 0 && naturalH > 0) {
    const scale = Math.min(element.w / naturalW, element.h / naturalH);
    const w = naturalW * scale;
    const h = naturalH * scale;
    return {
      x: element.x + (element.w - w) / 2,
      y: element.y + (element.h - h) / 2,
      w,
      h,
    };
  }
  return { x: element.x, y: element.y, w: element.w, h: element.h };
}

/** World-space bounds of the currently visible image region. */
export function imageVisibleWorldRect(element: Pick<ImageElement, "x" | "y" | "w" | "h" | "data">): Rect {
  if (isImageCropped(element.data.crop)) {
    return { x: element.x, y: element.y, w: element.w, h: element.h };
  }
  return imageFullWorldRect(element);
}

/** Adjusts `currentCrop` when switching to a shape preset (`square`, `circle`, `diamond` default to 1:1). */
export function applyCropShapePreset(
  full: Rect,
  currentCrop: Rect,
  shape: ImageCropShape,
  minSize: { w: number; h: number } = MIN_SIZE.image,
): Rect {
  if (shape === "rect") return currentCrop;
  if (Math.abs(currentCrop.w - currentCrop.h) <= 0.5) return currentCrop;
  const maxSide = Math.min(full.w, full.h);
  const minSide = Math.min(maxSide, Math.max(minSize.w, minSize.h));
  const side = clamp(Math.min(currentCrop.w, currentCrop.h), minSide, maxSide);
  const x = clamp(currentCrop.x + (currentCrop.w - side) / 2, full.x, full.x + full.w - side);
  const y = clamp(currentCrop.y + (currentCrop.h - side) / 2, full.y, full.y + full.h - side);
  return { x, y, w: side, h: side };
}

/** Resizes a crop rectangle from `handle`, clamped strictly inside `full`. */
export function resizeCropRect(
  full: Rect,
  startCrop: Rect,
  handle: Handle,
  dx: number,
  dy: number,
  opts: { keepAspect?: boolean; aspect?: number; minSize?: { w: number; h: number } } = {},
): Rect {
  const min = opts.minSize ?? MIN_SIZE.image;
  const minW = Math.min(min.w, full.w);
  const minH = Math.min(min.h, full.h);
  const right0 = startCrop.x + startCrop.w;
  const bottom0 = startCrop.y + startCrop.h;
  const fullRight = full.x + full.w;
  const fullBottom = full.y + full.h;

  if (!opts.keepAspect) {
    let left = startCrop.x;
    let top = startCrop.y;
    let right = right0;
    let bottom = bottom0;
    if (handle.includes("w")) left = clamp(startCrop.x + dx, full.x, right - minW);
    if (handle.includes("e")) right = clamp(right0 + dx, left + minW, fullRight);
    if (handle.includes("n")) top = clamp(startCrop.y + dy, full.y, bottom - minH);
    if (handle.includes("s")) bottom = clamp(bottom0 + dy, top + minH, fullBottom);
    return { x: left, y: top, w: right - left, h: bottom - top };
  }

  const aspect =
    opts.aspect && opts.aspect > 0
      ? opts.aspect
      : startCrop.h > 0
        ? startCrop.w / startCrop.h
        : 1;
  const maxFullW = Math.min(full.w, full.h * aspect);
  const effMinW = Math.min(maxFullW, Math.max(minW, minH * aspect));

  const isCorner =
    (handle.includes("n") || handle.includes("s")) && (handle.includes("w") || handle.includes("e"));
  if (isCorner) {
    const ax = handle.includes("w") ? right0 : startCrop.x;
    const ay = handle.includes("n") ? bottom0 : startCrop.y;
    const availW = handle.includes("w") ? ax - full.x : fullRight - ax;
    const availH = handle.includes("n") ? ay - full.y : fullBottom - ay;
    const maxW = Math.min(availW, availH * aspect);
    const rawW = handle.includes("w") ? startCrop.w - dx : startCrop.w + dx;
    const rawH = handle.includes("n") ? startCrop.h - dy : startCrop.h + dy;
    const candW = Math.abs(dx) >= Math.abs(dy) * aspect ? rawW : rawH * aspect;
    const w = clamp(candW, Math.min(effMinW, maxW), maxW);
    const h = w / aspect;
    return {
      x: handle.includes("w") ? ax - w : ax,
      y: handle.includes("n") ? ay - h : ay,
      w,
      h,
    };
  }

  if (handle === "e" || handle === "w") {
    const ax = handle === "w" ? right0 : startCrop.x;
    const cy = startCrop.y + startCrop.h / 2;
    const availW = handle === "w" ? ax - full.x : fullRight - ax;
    const availHalfH = Math.min(cy - full.y, fullBottom - cy);
    const maxW = Math.min(availW, availHalfH * 2 * aspect);
    const rawW = handle === "w" ? startCrop.w - dx : startCrop.w + dx;
    const w = clamp(rawW, Math.min(effMinW, maxW), maxW);
    const h = w / aspect;
    return {
      x: handle === "w" ? ax - w : ax,
      y: cy - h / 2,
      w,
      h,
    };
  }

  const ay = handle === "n" ? bottom0 : startCrop.y;
  const cx = startCrop.x + startCrop.w / 2;
  const availH = handle === "n" ? ay - full.y : fullBottom - ay;
  const availHalfW = Math.min(cx - full.x, fullRight - cx);
  const maxH = Math.min(availH, (availHalfW * 2) / aspect);
  const rawH = handle === "n" ? startCrop.h - dy : startCrop.h + dy;
  const effMinH = effMinW / aspect;
  const h = clamp(rawH, Math.min(effMinH, maxH), maxH);
  const w = h * aspect;
  return {
    x: cx - w / 2,
    y: handle === "n" ? ay - h : ay,
    w,
    h,
  };
}

/** Pans the underlying full image rect by `(dx, dy)` while keeping `crop` covered. */
export function panFullRectBehindCrop(startFull: Rect, crop: Rect, dx: number, dy: number): Rect {
  const x = clamp(startFull.x + dx, crop.x + crop.w - startFull.w, crop.x);
  const y = clamp(startFull.y + dy, crop.y + crop.h - startFull.h, crop.y);
  return { x, y, w: startFull.w, h: startFull.h };
}

/** Converts `(full, cropRect, shape)` into a server-valid `ElementPatch`. */
export function cropRectToElementPatch(full: Rect, cropRect: Rect, shape: ImageCropShape): ElementPatch {
  const safeW = Math.max(1, full.w);
  const safeH = Math.max(1, full.h);
  const rawX = clamp((cropRect.x - full.x) / safeW, 0, 0.999);
  const rawY = clamp((cropRect.y - full.y) / safeH, 0, 0.999);
  const rawWidth = clamp(cropRect.w / safeW, 0.001, 1 - rawX);
  const rawHeight = clamp(cropRect.h / safeH, 0.001, 1 - rawY);

  const nx = round4(rawX);
  const ny = round4(rawY);
  const nw = Math.min(round4(rawWidth), round4(1 - nx));
  const nh = Math.min(round4(rawHeight), round4(1 - ny));

  const isFullRect = shape === "rect" && nx <= 0.0005 && ny <= 0.0005 && nw >= 0.9995 && nh >= 0.9995;
  const crop: ImageCrop = isFullRect
    ? { x: 0, y: 0, width: 1, height: 1 }
    : {
        x: nx,
        y: ny,
        width: Math.max(0.001, nw),
        height: Math.max(0.001, nh),
        ...(shape === "rect" ? {} : { shape }),
      };

  return {
    x: cropRect.x,
    y: cropRect.y,
    w: cropRect.w,
    h: cropRect.h,
    data: { crop },
  };
}

/** Applies a crop shape preset directly onto an `ImageElement`. */
export function applyImageCropShapePatch(
  element: Pick<ImageElement, "x" | "y" | "w" | "h" | "data">,
  shape: ImageCropShape,
): ElementPatch {
  const full = imageFullWorldRect(element);
  const visible = imageVisibleWorldRect(element);
  const nextCrop = applyCropShapePreset(full, visible, shape);
  return cropRectToElementPatch(full, nextCrop, shape);
}

/** Resets crop and shape mask back to the full uncropped image bounds. */
export function resetImageCropPatch(element: Pick<ImageElement, "x" | "y" | "w" | "h" | "data">): ElementPatch {
  const full = imageFullWorldRect(element);
  return cropRectToElementPatch(full, full, "rect");
}
