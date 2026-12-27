import { useRef } from "react";
import type { AudioElement } from "@shared/types";
import { formatDuration } from "@shared/widgets";
import {
  formatMediaTime,
  PlayPauseButton,
  ScrubBar,
  useMediaPlayerState,
  VolumeControl,
} from "./MediaControls";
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
  const player = useMediaPlayerState(ref, durationMs, url);

  return (
    <div className="@container flex h-full w-full flex-col justify-center gap-1.5 rounded-md border border-line bg-surface px-3 py-2 shadow-sm">
      <div className="flex items-baseline justify-between gap-2">
        <span className="truncate text-sm font-medium text-ink">{title || "Audio"}</span>
        <span className="shrink-0 text-[11px] tabular-nums text-ink-muted">
          {url
            ? `${formatMediaTime(player.currentSec)} / ${formatMediaTime(player.durationSec)}`
            : formatDuration(durationMs)}
        </span>
      </div>
      {url ? (
        <>
          <audio
            ref={ref}
            src={url}
            preload="metadata"
            onLoadedMetadata={player.mediaEvents.onLoadedMetadata}
            onDurationChange={player.mediaEvents.onDurationChange}
            onTimeUpdate={player.mediaEvents.onTimeUpdate}
            onVolumeChange={player.mediaEvents.onVolumeChange}
            onRateChange={player.mediaEvents.onRateChange}
            onError={player.mediaEvents.onError}
            onCanPlay={player.mediaEvents.onCanPlay}
            onPlay={(event) => {
              player.mediaEvents.onPlayState(true);
              pauseOtherMedia(event.currentTarget);
              sync.onPlay();
            }}
            onPause={(event) => {
              player.mediaEvents.onPlayState(false);
              clearPlayingMedia(event.currentTarget);
              sync.onPause();
            }}
            onSeeked={sync.onSeeked}
            onEnded={() => {
              player.mediaEvents.onPlayState(false);
              sync.onEnded();
            }}
          />
          {player.error ? (
            <span className="text-xs text-danger">Unable to load audio</span>
          ) : (
            <div className="flex items-center gap-2" data-interactive>
              <PlayPauseButton playing={player.playing} onClick={player.togglePlay} />
              <ScrubBar
                currentSec={player.currentSec}
                durationSec={player.durationSec}
                onSeek={player.seekTo}
              />
              <button
                type="button"
                onClick={(event) => {
                  event.stopPropagation();
                  player.cycleRate();
                }}
                title="Playback speed"
                aria-label={`Playback speed ${player.playbackRate}x`}
                className="hidden h-7 shrink-0 cursor-pointer items-center justify-center rounded-xs border border-line bg-surface px-1.5 text-[11px] font-medium tabular-nums text-ink-soft hover:bg-surface-muted hover:text-ink @[250px]:inline-flex"
              >
                {player.playbackRate}x
              </button>
              <VolumeControl
                volume={player.volume}
                muted={player.muted}
                onToggleMute={player.toggleMute}
                onVolumeChange={player.setVolume}
              />
            </div>
          )}
        </>
      ) : (
        <span className="text-xs text-ink-faint">No audio</span>
      )}
    </div>
  );
}
