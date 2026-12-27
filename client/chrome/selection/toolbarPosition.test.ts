import { describe, expect, it } from "vitest";
import { placePopover, placeSelectionToolbar, selectionWorldBounds } from "./toolbarPosition";

describe("selectionWorldBounds", () => {
  it("returns null for empty selection", () => {
    expect(selectionWorldBounds([])).toBeNull();
  });

  it("computes the combined bounding box of multiple elements", () => {
    expect(
      selectionWorldBounds([
        { x: 100, y: 50, w: 120, h: 80 },
        { x: 40, y: 90, w: 60, h: 100 },
      ]),
    ).toEqual({ x: 40, y: 50, w: 180, h: 140 });
  });
});

describe("placeSelectionToolbar", () => {
  const surface = { w: 1200, h: 800 };
  const toolbar = { w: 400, h: 44 };

  it("centres above the selection regardless of zoom", () => {
    const atOne = placeSelectionToolbar({
      worldRect: { x: 400, y: 300, w: 200, h: 100 },
      viewport: { tx: 0, ty: 0, k: 1 },
      surfaceSize: surface,
      toolbarSize: toolbar,
    });
    expect(atOne).toEqual({ left: 300, top: 242, placement: "above" });

    // At 0.5x zoom with pan, world (400..600, 300..400) -> screen (300..400, 250..300), center = 350
    const zoomedOut = placeSelectionToolbar({
      worldRect: { x: 400, y: 300, w: 200, h: 100 },
      viewport: { tx: 100, ty: 100, k: 0.5 },
      surfaceSize: surface,
      toolbarSize: toolbar,
    });
    expect(zoomedOut).toEqual({ left: 150, top: 192, placement: "above" });
  });

  it("flips below when the element is near the top edge", () => {
    const pos = placeSelectionToolbar({
      worldRect: { x: 400, y: 20, w: 200, h: 80 },
      viewport: { tx: 0, ty: 0, k: 1 },
      surfaceSize: surface,
      toolbarSize: toolbar,
    });
    expect(pos).toEqual({ left: 300, top: 114, placement: "below" });
  });

  it("clamps horizontally and vertically within the surface when element overflows edges", () => {
    const overflowRight = placeSelectionToolbar({
      worldRect: { x: -500, y: -500, w: 3000, h: 3000 },
      viewport: { tx: 0, ty: 0, k: 1 },
      surfaceSize: surface,
      toolbarSize: toolbar,
    });
    expect(overflowRight.left).toBe(790);
    expect(overflowRight.top).toBeGreaterThanOrEqual(10);
    expect(overflowRight.top).toBeLessThanOrEqual(surface.h - toolbar.h - 10);

    const overflowLeft = placeSelectionToolbar({
      worldRect: { x: -200, y: 200, w: 100, h: 100 },
      viewport: { tx: 0, ty: 0, k: 1 },
      surfaceSize: surface,
      toolbarSize: toolbar,
    });
    expect(overflowLeft.left).toBe(10);
  });
});

describe("placePopover", () => {
  it("opens below the trigger when space permits and clamps horizontally", () => {
    const rect = placePopover(
      { left: 1050, right: 1090, top: 100, bottom: 132 },
      { w: 220, h: 200 },
      { w: 1200, h: 800 },
    );
    expect(rect.left).toBe(972);
    expect(rect.top).toBe(138);
  });

  it("flips above when near the bottom of the screen", () => {
    const rect = placePopover(
      { left: 300, right: 340, top: 720, bottom: 752 },
      { w: 200, h: 220 },
      { w: 1200, h: 800 },
    );
    expect(rect.top).toBe(494);
  });
});
