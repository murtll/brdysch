import { useState } from "react";
import type { ImageElement } from "@shared/types";

export function ImageView({ element }: { element: ImageElement }) {
  const { url, alt } = element.data;
  const [loaded, setLoaded] = useState(false);
  if (!url) {
    return (
      <div className="flex h-full w-full items-center justify-center rounded-md border border-dashed border-gray-300 bg-gray-50 text-xs text-gray-400">
        No image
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
      {loaded ? null : (
        <div
          role="status"
          aria-label="Loading image"
          className="absolute inset-0 flex items-center justify-center rounded-md border border-dashed border-gray-300 bg-gray-50/80"
        >
          <span className="h-5 w-5 animate-spin rounded-pill border-2 border-gray-300 border-t-blue-500" />
        </div>
      )}
    </div>
  );
}
