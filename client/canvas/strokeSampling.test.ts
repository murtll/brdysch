import { describe, expect, it } from "vitest";
import { appendStrokePoint, pointsAttr, sampleStroke, strokeEventSamples, STROKE_SAMPLE_SCREEN_PX } from "./strokeSampling";

describe("strokeSampling", () => {
  it("reads every coalesced pointer sample so fast strokes stay smooth", () => {
    const samples = [
      { clientX: 10, clientY: 0 },
      { clientX: 20, clientY: 5 },
      { clientX: 30, clientY: 10 },
    ];
    const event = { clientX: 30, clientY: 10, getCoalescedEvents: () => samples };
    expect(strokeEventSamples(event)).toEqual(samples);
  });

  it("falls back to the event itself when coalesced events are unavailable or empty", () => {
    expect(strokeEventSamples({ clientX: 4, clientY: 8 })).toEqual([{ clientX: 4, clientY: 8 }]);
    expect(strokeEventSamples({ clientX: 4, clientY: 8, getCoalescedEvents: () => [] })).toEqual([{ clientX: 4, clientY: 8 }]);
  });

  it("drops points closer than the screen-space threshold to the previous point", () => {
    const points: number[] = [];
    expect(appendStrokePoint(points, { x: 0, y: 0 }, 1)).toBe(true);
    expect(appendStrokePoint(points, { x: 0.5, y: 0 }, 1)).toBe(false);
    expect(appendStrokePoint(points, { x: STROKE_SAMPLE_SCREEN_PX + 0.1, y: 0 }, 1)).toBe(true);
    expect(points).toEqual([0, 0, STROKE_SAMPLE_SCREEN_PX + 0.1, 0]);
  });

  it("measures the threshold on screen, so a zoomed-in stroke still samples densely", () => {
    // At zoom 4, 0.5 world px is 2 screen px: accepted. At zoom 0.1 it is 0.05 screen px: dropped.
    const zoomedIn: number[] = [];
    appendStrokePoint(zoomedIn, { x: 0, y: 0 }, 4);
    expect(appendStrokePoint(zoomedIn, { x: 0.5, y: 0 }, 4)).toBe(true);

    const zoomedOut: number[] = [];
    appendStrokePoint(zoomedOut, { x: 0, y: 0 }, 0.1);
    expect(appendStrokePoint(zoomedOut, { x: 0.5, y: 0 }, 0.1)).toBe(false);
  });

  it("samples a whole coalesced batch through the threshold and counts the kept points", () => {
    const points: number[] = [];
    // 20 screen px apart = 2 world px at zoom 1, above the 1.5 px threshold.
    const samples = [0, 1, 2, 3, 4, 5].map((i) => ({ clientX: i * 20, clientY: 0 }));
    const added = sampleStroke(
      points,
      samples,
      (sample) => ({ x: sample.clientX / 10, y: sample.clientY / 10 }),
      1,
    );
    expect(added).toBe(6);
    expect(points).toHaveLength(12);
  });

  it("formats an SVG points attribute rounded to 2 decimals and drops an odd tail", () => {
    expect(pointsAttr([1.23456, -0.1, 10, 20.005, 99])).toBe("1.23,-0.1 10,20.01");
    expect(pointsAttr([])).toBe("");
  });
});
