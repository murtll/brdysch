import type { ImageElement } from "@shared/types";

export function ImageView({ element }: { element: ImageElement }) {
  const { url, alt } = element.data;
  if (!url) {
    return (
      <div className="flex h-full w-full items-center justify-center rounded-md border border-dashed border-gray-300 bg-gray-50 text-xs text-gray-400">
        No image
      </div>
    );
  }
  return (
    <img
      src={url}
      alt={alt}
      draggable={false}
      className="pointer-events-none h-full w-full select-none object-contain"
    />
  );
}
