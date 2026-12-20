import { screenToWorld } from "@shared/canvas";
import { ZOOM_STEP } from "@shared/constants";
import { createElement } from "@shared/elements";
import { beforeEach, describe, expect, it } from "vitest";
import { setSurface, surfaceOrigin, useViewportStore, viewportCenter, viewportSize } from "./viewportStore";

const ANCHOR = { x: 120, y: 80 };

describe("viewportStore zoom", () => {
  beforeEach(() => {
    setSurface(null);
    useViewportStore.setState({ tx: 0, ty: 0, k: 1 });
  });

  it("compounds relative zoom steps instead of snapping to the step factor", () => {
    useViewportStore.getState().zoomAt(ANCHOR, ZOOM_STEP);
    expect(useViewportStore.getState().k).toBeCloseTo(1.2, 12);

    useViewportStore.getState().zoomAt(ANCHOR, ZOOM_STEP);
    expect(useViewportStore.getState().k).toBeCloseTo(1.44, 12);
  });

  it("accumulates ctrl+wheel ticks", () => {
    const factor = 1.1;
    for (let tick = 0; tick < 3; tick += 1) useViewportStore.getState().zoomAt(ANCHOR, factor);
    expect(useViewportStore.getState().k).toBeCloseTo(factor ** 3, 12);
  });

  it("zoomTo sets an absolute zoom while keeping the anchor's world point fixed", () => {
    useViewportStore.setState({ tx: 40, ty: -10, k: 2 });
    const before = screenToWorld(useViewportStore.getState(), ANCHOR.x, ANCHOR.y);

    useViewportStore.getState().zoomTo(1, ANCHOR);

    const state = useViewportStore.getState();
    expect(state.k).toBe(1);
    expect(screenToWorld(state, ANCHOR.x, ANCHOR.y)).toEqual(before);
  });
});

describe("viewportStore surface", () => {
  beforeEach(() => {
    setSurface(null);
    useViewportStore.setState({ tx: 0, ty: 0, k: 1 });
  });

  it("reports the canvas surface size and centre, not the window", () => {
    setSurface({ x: 48, y: 48, w: 900, h: 600 });

    expect(viewportSize()).toEqual({ w: 900, h: 600 });
    expect(viewportCenter()).toEqual({ x: 450, y: 300 });
    expect(surfaceOrigin()).toEqual({ x: 48, y: 48 });
  });

  it("falls back to an empty viewport before a canvas mounts", () => {
    expect(viewportSize()).toEqual({ w: 0, h: 0 });
    expect(surfaceOrigin()).toEqual({ x: 0, y: 0 });
  });

  it("fits elements into the surface size", () => {
    setSurface({ x: 48, y: 48, w: 400, h: 300 });
    const element = createElement("sticky", { id: "e1", boardId: "b1", createdBy: "u1", x: 0, y: 0 });
    expect({ w: element.w, h: element.h }).toEqual({ w: 200, h: 200 });

    useViewportStore.getState().fitAll([element], viewportSize());

    // 400x300 surface minus 80 of padding per side: the height is the binding constraint.
    const state = useViewportStore.getState();
    expect(state.k).toBeCloseTo(0.7, 12);
    expect(state.tx).toBeCloseTo(200 - 100 * 0.7, 12);
    expect(state.ty).toBeCloseTo(150 - 100 * 0.7, 12);
  });
});
