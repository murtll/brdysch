// Freehand stroke sampling. Pure, no DOM, so the smoothness rules are unit-testable.

export interface StrokeLike {
  clientX: number;
  clientY: number;
  getCoalescedEvents?: () => Array<{ clientX: number; clientY: number }>;
}

/** Minimum distance between stored points, in screen pixels (constant on screen at every zoom). */
export const STROKE_SAMPLE_SCREEN_PX = 1.5;

/**
 * Browser pointermove events are coalesced per frame; the intermediate positions only exist in
 * getCoalescedEvents(). Using them keeps a fast stroke smooth instead of connecting every frame's
 * last sample with straight segments.
 */
export function strokeEventSamples(event: StrokeLike): Array<{ clientX: number; clientY: number }> {
  const coalesced = typeof event.getCoalescedEvents === "function" ? event.getCoalescedEvents() : [];
  if (coalesced.length === 0) return [{ clientX: event.clientX, clientY: event.clientY }];
  return coalesced.map((sample) => ({ clientX: sample.clientX, clientY: sample.clientY }));
}

/**
 * Appends a world-space point if it is at least `minScreenPx` away on screen from the last stored
 * point. Measuring in screen pixels keeps the input density constant at every zoom level.
 */
export function appendStrokePoint(
  points: number[],
  world: { x: number; y: number },
  zoom: number,
  minScreenPx: number = STROKE_SAMPLE_SCREEN_PX,
): boolean {
  const lastX = points[points.length - 2];
  const lastY = points[points.length - 1];
  if (lastX !== undefined && lastY !== undefined) {
    const dxScreen = (world.x - lastX) * zoom;
    const dyScreen = (world.y - lastY) * zoom;
    if (Math.hypot(dxScreen, dyScreen) < minScreenPx) return false;
  }
  points.push(world.x, world.y);
  return true;
}

/** Feeds every coalesced sample through the screen-space filter; returns how many points were added. */
export function sampleStroke(
  points: number[],
  samples: readonly { clientX: number; clientY: number }[],
  toWorld: (sample: { clientX: number; clientY: number }) => { x: number; y: number },
  zoom: number,
  minScreenPx: number = STROKE_SAMPLE_SCREEN_PX,
): number {
  let added = 0;
  for (const sample of samples) {
    if (appendStrokePoint(points, toWorld(sample), zoom, minScreenPx)) added += 1;
  }
  return added;
}

/** SVG `points` attribute for a flat [x0,y0,x1,y1,…] list, rounded to 2 decimals; an odd tail is dropped. */
export function pointsAttr(points: readonly number[]): string {
  const pairs: string[] = [];
  for (let i = 0; i + 1 < points.length; i += 2) {
    const x = Math.round((points[i] ?? 0) * 100) / 100;
    const y = Math.round((points[i + 1] ?? 0) * 100) / 100;
    pairs.push(`${x},${y}`);
  }
  return pairs.join(" ");
}
