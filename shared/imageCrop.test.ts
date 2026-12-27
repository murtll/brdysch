import { describe, expect, it } from "vitest";
import { createElement } from "./elements";
import {
  applyCropShapePreset,
  applyImageCropShapePatch,
  cropRectToElementPatch,
  imageClipPath,
  imageFullWorldRect,
  imageVisibleWorldRect,
  isImageCropped,
  panFullRectBehindCrop,
  resetImageCropPatch,
  resizeCropRect,
} from "./imageCrop";
import type { ImageElement } from "./types";

function makeImage(overrides: Partial<ImageElement> = {}): ImageElement {
  return {
    ...createElement("image", {
      id: "img-1",
      boardId: "b-1",
      createdBy: "u-1",
      x: 100,
      y: 200,
      w: 400,
      h: 200,
      data: {
        uploadId: "up-1",
        url: "/uploads/photo.png",
        naturalW: 800,
        naturalH: 400,
        alt: "photo",
      },
    }),
    ...overrides,
  } as ImageElement;
}

describe("imageCrop helpers", () => {
  it("computes clip paths and cropped state", () => {
    expect(imageClipPath("rect")).toBeUndefined();
    expect(imageClipPath("square")).toBeUndefined();
    expect(imageClipPath("circle")).toBe("ellipse(50% 50% at 50% 50%)");
    expect(imageClipPath("diamond")).toBe("polygon(50% 0%, 100% 50%, 50% 100%, 0% 50%)");

    expect(isImageCropped(undefined)).toBe(false);
    expect(isImageCropped({ x: 0, y: 0, width: 1, height: 1 })).toBe(false);
    expect(isImageCropped({ x: 0, y: 0, width: 1, height: 1, shape: "circle" })).toBe(true);
    expect(isImageCropped({ x: 0.1, y: 0, width: 0.9, height: 1 })).toBe(true);
  });

  it("recovers full image bounds for letterboxed and already-cropped images", () => {
    const letterboxed = makeImage({
      x: 0,
      y: 0,
      w: 400,
      h: 400,
      data: { uploadId: "u", url: "/u.png", naturalW: 400, naturalH: 200, alt: "" },
    });
    expect(imageFullWorldRect(letterboxed)).toEqual({ x: 0, y: 100, w: 400, h: 200 });
    expect(imageVisibleWorldRect(letterboxed)).toEqual({ x: 0, y: 100, w: 400, h: 200 });

    const cropped = makeImage({
      x: 100,
      y: 125,
      w: 200,
      h: 150,
      data: {
        uploadId: "u",
        url: "/u.png",
        naturalW: 400,
        naturalH: 300,
        alt: "",
        crop: { x: 0.25, y: 0.25, width: 0.5, height: 0.5, shape: "diamond" },
      },
    });
    expect(imageFullWorldRect(cropped)).toEqual({ x: 0, y: 50, w: 400, h: 300 });
    expect(imageVisibleWorldRect(cropped)).toEqual({ x: 100, y: 125, w: 200, h: 150 });
  });

  it("centers a 1:1 crop box when switching to square, circle or diamond", () => {
    const img = makeImage();
    const circlePatch = applyImageCropShapePatch(img, "circle");
    expect(circlePatch).toEqual({
      x: 200,
      y: 200,
      w: 200,
      h: 200,
      data: { crop: { x: 0.25, y: 0, width: 0.5, height: 1, shape: "circle" } },
    });

    const reset = resetImageCropPatch({
      ...img,
      x: 200,
      y: 200,
      w: 200,
      h: 200,
      data: { ...img.data, crop: { x: 0.25, y: 0, width: 0.5, height: 1, shape: "circle" } },
    });
    expect(reset).toEqual({
      x: 100,
      y: 200,
      w: 400,
      h: 200,
      data: { crop: { x: 0, y: 0, width: 1, height: 1 } },
    });
  });

  it("clamps crop resize strictly inside the full image and preserves 1:1 for square", () => {
    const full = { x: 0, y: 0, w: 400, h: 300 };
    const start = { x: 50, y: 50, w: 200, h: 200 };

    const free = resizeCropRect(full, start, "nw", -200, -200, { keepAspect: false });
    expect(free).toEqual({ x: 0, y: 0, w: 250, h: 250 });

    const square = resizeCropRect(full, start, "se", 300, 50, { keepAspect: true, aspect: 1 });
    expect(square.w).toBe(square.h);
    expect(square.x + square.w).toBeLessThanOrEqual(400);
    expect(square.y + square.h).toBeLessThanOrEqual(300);

    const edgeSquare = resizeCropRect(full, start, "e", 200, 0, { keepAspect: true, aspect: 1 });
    expect(edgeSquare.w).toBe(edgeSquare.h);
    expect(edgeSquare.y).toBeGreaterThanOrEqual(0);
    expect(edgeSquare.y + edgeSquare.h).toBeLessThanOrEqual(300);

    const preset = applyCropShapePreset(full, { x: 0, y: 0, w: 400, h: 300 }, "diamond");
    expect(preset).toEqual({ x: 50, y: 0, w: 300, h: 300 });
  });

  it("pans the full image behind the crop frame without exposing outside bounds", () => {
    const full = { x: 0, y: 0, w: 400, h: 300 };
    const crop = { x: 100, y: 50, w: 200, h: 200 };

    // Dragging too far right clamps full.x to crop.x (100)
    expect(panFullRectBehindCrop(full, crop, 500, 500)).toEqual({ x: 100, y: 50, w: 400, h: 300 });
    // Dragging too far left clamps full.x + full.w to crop.x + crop.w (-100)
    expect(panFullRectBehindCrop(full, crop, -500, -500)).toEqual({ x: -100, y: -50, w: 400, h: 300 });

    const patch = cropRectToElementPatch({ x: -100, y: -50, w: 400, h: 300 }, crop, "square");
    expect(patch.data?.["crop"]).toEqual({ x: 0.5, y: 0.3333, width: 0.5, height: 0.6667, shape: "square" });
  });
});
