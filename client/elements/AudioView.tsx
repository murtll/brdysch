import { useRef } from "react";
import type { AudioElement } from "@shared/types";
import { formatDuration } from "@shared/widgets";
import { useMediaSync } from "./mediaSync";

let playingMedia: HTMLMediaElement | null = null;

// Playback is exclusive across the board: starting one element pauses every other one.
export function pauseOtherMedia(current: HTMLMediaElement) {
  if (playingMedia !== null && playingMedia !== current) playingMedia.pause();
  playingMedia = current;
}

export function clearPlayingMedia(current: HTMLMediaElement) {
  if (playingMedia === current) playingMedia = null;
}

export function AudioView({ element }: { element: AudioElement }) {
  const { url, title, durationMs } = element.data;
  const ref = useRef<HTMLAudioElement | null>(null);
  const sync = useMediaSync(element, ref);
  return (
    <div className="flex h-full w-full flex-col justify-center gap-1 rounded-md border border-gray-200 bg-white px-3 py-2 shadow-sm">
      <div className="flex items-baseline justify-between gap-2">
        <span className="truncate text-sm font-medium text-gray-900">{title || "Audio"}</span>
        <span className="shrink-0 text-[11px] text-gray-500">{formatDuration(durationMs)}</span>
      </div>
      {url ? (
        <audio
          ref={ref}
          src={url}
          controls
          preload="metadata"
          data-interactive
          className="w-full"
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
        <span className="text-xs text-gray-400">No audio</span>
      )}
    </div>
  );
}
