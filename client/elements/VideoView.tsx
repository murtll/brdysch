import { clsx } from "clsx";
import { Maximize2, Minimize2, Play } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { VideoElement } from "@shared/types";
import { formatDuration } from "@shared/widgets";
import { clearPlayingMedia, pauseOtherMedia } from "./AudioView";
import {
  formatMediaTime,
  PlayPauseButton,
  ScrubBar,
  useMediaPlayerState,
  VolumeControl,
} from "./MediaControls";
import { useMediaSync } from "./mediaSync";

export function VideoView({ element }: { element: VideoElement }) {
  const { url, title, durationMs } = element.data;
  const ref = useRef<HTMLVideoElement | null>(null);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const sync = useMediaSync(element, ref);
  const player = useMediaPlayerState(ref, durationMs, url);
  const [fullscreen, setFullscreen] = useState(false);
  const [volumeOpen, setVolumeOpen] = useState(false);

  useEffect(() => {
    const onFsChange = () => {
      setFullscreen(document.fullscreenElement === stageRef.current);
    };
    document.addEventListener("fullscreenchange", onFsChange);
    return () => document.removeEventListener("fullscreenchange", onFsChange);
  }, []);

  const toggleFullscreen = () => {
    const stage = stageRef.current;
    if (!stage) return;
    if (document.fullscreenElement === stage) {
      void document.exitFullscreen().catch(() => {});
    } else {
      void stage.requestFullscreen?.().catch(() => {});
    }
  };

  return (
    <div className="flex h-full w-full flex-col gap-1 overflow-hidden rounded-md border border-line bg-surface shadow-sm">
      <div className="flex shrink-0 items-baseline justify-between gap-2 px-2 pt-1">
        <span className="truncate text-xs font-medium text-ink">{title || "Video"}</span>
        <span className="shrink-0 text-[10px] tabular-nums text-ink-muted">{formatDuration(durationMs)}</span>
      </div>
      {url ? (
        <div
          ref={stageRef}
          className="@container group relative min-h-0 w-full flex-1 overflow-hidden bg-black"
          data-interactive
        >
          <video
            ref={ref}
            src={url}
            preload="metadata"
            playsInline
            className="h-full w-full cursor-pointer object-contain"
            onClick={(event) => {
              event.stopPropagation();
              player.togglePlay();
            }}
            onDoubleClick={(event) => {
              event.stopPropagation();
              toggleFullscreen();
            }}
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
            <div className="pointer-events-none absolute inset-0 flex items-center justify-center bg-black/75 text-xs text-danger">
              Unable to load video
            </div>
          ) : (
            <>
              {!player.playing ? (
                <button
                  type="button"
                  onClick={(event) => {
                    event.stopPropagation();
                    player.togglePlay();
                  }}
                  aria-label="Play video"
                  className="absolute top-1/2 left-1/2 flex h-10 w-10 -translate-x-1/2 -translate-y-1/2 cursor-pointer items-center justify-center rounded-sm border border-white/25 bg-black/60 text-white transition-colors hover:bg-black/80"
                >
                  <Play size={18} aria-hidden />
                </button>
              ) : null}

              <div
                data-interactive
                onPointerDown={(event) => event.stopPropagation()}
                className={clsx(
                  "absolute inset-x-0 bottom-0 flex items-center gap-1.5 bg-black/75 px-2 py-1 text-white transition-opacity",
                  player.playing && !volumeOpen ? "opacity-0 group-hover:opacity-100 group-focus-within:opacity-100" : "opacity-100",
                )}
              >
                <PlayPauseButton playing={player.playing} variant="overlay" onClick={player.togglePlay} />
                <ScrubBar
                  currentSec={player.currentSec}
                  durationSec={player.durationSec}
                  variant="overlay"
                  onSeek={player.seekTo}
                />
                <span className="hidden shrink-0 text-[10px] tabular-nums text-white/85 @[220px]:inline">
                  {formatMediaTime(player.currentSec)} / {formatMediaTime(player.durationSec)}
                </span>
                <button
                  type="button"
                  onClick={(event) => {
                    event.stopPropagation();
                    player.cycleRate();
                  }}
                  title="Playback speed"
                  aria-label={`Playback speed ${player.playbackRate}x`}
                  className="hidden h-6 shrink-0 cursor-pointer items-center justify-center rounded-xs px-1 text-[10px] font-medium tabular-nums text-white/90 hover:bg-white/15 hover:text-white @[320px]:inline-flex"
                >
                  {player.playbackRate}x
                </button>
                <VolumeControl
                  volume={player.volume}
                  muted={player.muted}
                  variant="overlay"
                  onToggleMute={player.toggleMute}
                  onVolumeChange={player.setVolume}
                  onPopoverOpenChange={setVolumeOpen}
                />
                <button
                  type="button"
                  onClick={(event) => {
                    event.stopPropagation();
                    toggleFullscreen();
                  }}
                  title={fullscreen ? "Exit fullscreen" : "Fullscreen"}
                  aria-label={fullscreen ? "Exit fullscreen" : "Fullscreen"}
                  className="inline-flex h-6 w-6 shrink-0 cursor-pointer items-center justify-center rounded-xs text-white/90 hover:bg-white/15 hover:text-white"
                >
                  {fullscreen ? <Minimize2 size={13} aria-hidden /> : <Maximize2 size={13} aria-hidden />}
                </button>
              </div>
            </>
          )}
        </div>
      ) : (
        <div className="flex min-h-0 flex-1 items-center justify-center text-xs text-ink-faint">No video</div>
      )}
    </div>
  );
}
