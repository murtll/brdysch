import { useState } from "react";
import type { ImageElement } from "@shared/types";

export function ImageView({ element }: { element: ImageElement }) {
  const { url, alt, crop } = element.data;
  const [loaded, setLoaded] = useState(false);
  if (!url) {
    return (
      <div className="flex h-full w-full items-center justify-center rounded-md border border-dashed border-line-strong bg-surface-sunken text-xs text-ink-faint">
        No image
      </div>
    );
  }
  const loader = loaded ? null : (
    <div
      role="status"
      aria-label="Loading image"
      className="absolute inset-0 flex items-center justify-center rounded-md border border-dashed border-line-strong bg-surface-sunken/80"
    >
      <span className="h-5 w-5 animate-spin rounded-pill border-2 border-line-strong border-t-blue-500" />
    </div>
  );
  if (crop && (crop.x > 0 || crop.y > 0 || crop.width < 1 || crop.height < 1)) {
    // The element box is the visible region; the full image is offset and scaled behind it.
    const fullWidth = element.w / Math.max(0.001, crop.width);
    const fullHeight = element.h / Math.max(0.001, crop.height);
    return (
      <div className="relative h-full w-full overflow-hidden">
        <img
          src={url}
          alt={alt}
          draggable={false}
          onLoad={() => setLoaded(true)}
          className="pointer-events-none absolute max-w-none select-none"
          style={{
            width: fullWidth,
            height: fullHeight,
            left: -crop.x * fullWidth,
            top: -crop.y * fullHeight,
          }}
        />
        {loader}
      </div>
    );
  }
  return (
    <div className="relative h-full w-full">
      <img
        src={url}
        alt={alt}
        draggable={false}
        onLoad={() => setLoaded(true)}
        className="pointer-events-none h-full w-full select-none object-contain"
      />
      {loader}
    </div>
  );
}
