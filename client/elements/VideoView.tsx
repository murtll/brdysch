import { useRef } from "react";
import type { VideoElement } from "@shared/types";
import { formatDuration } from "@shared/widgets";
import { clearPlayingMedia, pauseOtherMedia } from "./AudioView";
import { useMediaSync } from "./mediaSync";

export function VideoView({ element }: { element: VideoElement }) {
  const { url, title, durationMs } = element.data;
  const ref = useRef<HTMLVideoElement | null>(null);
  const sync = useMediaSync(element, ref);
  return (
    <div className="flex h-full w-full flex-col gap-1 overflow-hidden rounded-md border border-gray-200 bg-white shadow-sm">
      <div className="flex shrink-0 items-baseline justify-between gap-2 px-2 pt-1">
        <span className="truncate text-xs font-medium text-gray-900">{title || "Video"}</span>
        <span className="shrink-0 text-[10px] text-gray-500">{formatDuration(durationMs)}</span>
      </div>
      {url ? (
        <video
          ref={ref}
          src={url}
          controls
          preload="metadata"
          data-interactive
          className="min-h-0 w-full flex-1 bg-black object-contain"
          onPlay={(event) => {
            pauseOtherMedia(event.currentTarget);
            sync.onPlay();
          }}
          onPause={(event) => {
            clearPlayingMedia(event.currentTarget);
            sync.onPause();
          }}
          onSeeked={sync.onSeeked}
          onEnded={sync.onEnded}
        />
      ) : (
        <div className="flex min-h-0 flex-1 items-center justify-center text-xs text-gray-400">No video</div>
      )}
    </div>
  );
}
