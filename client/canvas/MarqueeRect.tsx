import type { Rect } from "@shared/canvas";

export function MarqueeRect({ rect }: { rect: Rect }) {
  return (
    <div
      className="pointer-events-none absolute border border-blue-500 bg-blue-500/10"
      style={{ left: rect.x, top: rect.y, width: rect.w, height: rect.h }}
    />
  );
}
