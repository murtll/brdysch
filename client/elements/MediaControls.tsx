import { clsx } from "clsx";
import { Pause, Play, Volume1, Volume2, VolumeX } from "lucide-react";
import { useCallback, useEffect, useRef, useState, type RefObject } from "react";
import { createPortal } from "react-dom";
import { formatDuration } from "@shared/widgets";

const PLAYBACK_RATES = [1, 1.25, 1.5, 2, 0.75] as const;

export function formatMediaTime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0) return "0:00";
  return formatDuration(Math.floor(seconds * 1000));
}

export interface MediaPlayerState {
  playing: boolean;
  currentSec: number;
  durationSec: number;
  muted: boolean;
  volume: number;
  playbackRate: number;
  error: boolean;
  togglePlay: () => void;
  seekTo: (seconds: number) => void;
  toggleMute: () => void;
  setVolume: (volume: number) => void;
  cycleRate: () => void;
  mediaEvents: {
    onLoadedMetadata: () => void;
    onDurationChange: () => void;
    onTimeUpdate: () => void;
    onVolumeChange: () => void;
    onRateChange: () => void;
    onError: () => void;
    onCanPlay: () => void;
    onPlayState: (playing: boolean) => void;
  };
}

export function useMediaPlayerState(
  ref: RefObject<HTMLMediaElement | null>,
  fallbackDurationMs: number,
  url: string,
): MediaPlayerState {
  const fallbackSec = fallbackDurationMs > 0 ? fallbackDurationMs / 1000 : 0;
  const [playing, setPlaying] = useState(false);
  const [currentSec, setCurrentSec] = useState(0);
  const [durationSec, setDurationSec] = useState(fallbackSec);
  const [muted, setMuted] = useState(false);
  const [volume, setVolumeState] = useState(1);
  const [playbackRate, setPlaybackRate] = useState(1);
  const [error, setError] = useState(false);

  useEffect(() => {
    setPlaying(false);
    setCurrentSec(0);
    setDurationSec(fallbackDurationMs > 0 ? fallbackDurationMs / 1000 : 0);
    setError(false);
  }, [url, fallbackDurationMs]);

  const syncMetadata = useCallback(() => {
    const node = ref.current;
    if (!node) return;
    if (Number.isFinite(node.duration) && node.duration > 0) {
      setDurationSec(node.duration);
    }
    setMuted(node.muted);
    setVolumeState(node.volume);
    setPlaybackRate(node.playbackRate);
  }, [ref]);

  const togglePlay = useCallback(() => {
    const node = ref.current;
    if (!node) return;
    if (node.paused) {
      void node.play().catch(() => {
        // Browser may block playback until user gesture or while loading.
      });
    } else {
      node.pause();
    }
  }, [ref]);

  const seekTo = useCallback(
    (seconds: number) => {
      const node = ref.current;
      if (!node) return;
      const max = Number.isFinite(node.duration) && node.duration > 0 ? node.duration : durationSec;
      const clamped = Math.max(0, max > 0 ? Math.min(max, seconds) : 0);
      node.currentTime = clamped;
      setCurrentSec(clamped);
    },
    [durationSec, ref],
  );

  const toggleMute = useCallback(() => {
    const node = ref.current;
    if (!node) return;
    node.muted = !node.muted;
    setMuted(node.muted);
  }, [ref]);

  const setVolume = useCallback(
    (next: number) => {
      const node = ref.current;
      const clamped = Math.max(0, Math.min(1, next));
      if (!node) return;
      node.volume = clamped;
      if (clamped > 0 && node.muted) node.muted = false;
      setVolumeState(node.volume);
      setMuted(node.muted);
    },
    [ref],
  );

  const cycleRate = useCallback(() => {
    const node = ref.current;
    if (!node) return;
    const idx = PLAYBACK_RATES.indexOf(node.playbackRate as (typeof PLAYBACK_RATES)[number]);
    const next = PLAYBACK_RATES[(idx + 1) % PLAYBACK_RATES.length] ?? 1;
    node.playbackRate = next;
    setPlaybackRate(next);
  }, [ref]);

  return {
    playing,
    currentSec,
    durationSec,
    muted,
    volume,
    playbackRate,
    error,
    togglePlay,
    seekTo,
    toggleMute,
    setVolume,
    cycleRate,
    mediaEvents: {
      onLoadedMetadata: syncMetadata,
      onDurationChange: syncMetadata,
      onTimeUpdate: () => {
        const node = ref.current;
        if (node) setCurrentSec(node.currentTime);
      },
      onVolumeChange: () => {
        const node = ref.current;
        if (!node) return;
        setMuted(node.muted);
        setVolumeState(node.volume);
      },
      onRateChange: () => {
        const node = ref.current;
        if (node) setPlaybackRate(node.playbackRate);
      },
      onError: () => {
        setPlaying(false);
        setError(true);
      },
      onCanPlay: () => setError(false),
      onPlayState: (nextPlaying) => setPlaying(nextPlaying),
    },
  };
}

export interface ScrubBarProps {
  currentSec: number;
  durationSec: number;
  disabled?: boolean;
  variant?: "surface" | "overlay";
  onSeek: (seconds: number) => void;
}

export function ScrubBar({ currentSec, durationSec, disabled, variant = "surface", onSeek }: ScrubBarProps) {
  const trackRef = useRef<HTMLDivElement | null>(null);
  const [scrubSec, setScrubSec] = useState<number | null>(null);
  const [hovered, setHovered] = useState(false);

  const displayedSec = scrubSec ?? currentSec;
  const pct = durationSec > 0 ? Math.max(0, Math.min(100, (displayedSec / durationSec) * 100)) : 0;

  const secFromClientX = (clientX: number): number => {
    const rect = trackRef.current?.getBoundingClientRect();
    if (!rect || rect.width <= 0 || durationSec <= 0) return 0;
    const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
    return ratio * durationSec;
  };

  return (
    <div
      ref={trackRef}
      role="slider"
      tabIndex={disabled ? -1 : 0}
      aria-label="Seek"
      aria-valuemin={0}
      aria-valuemax={Math.round(durationSec)}
      aria-valuenow={Math.round(displayedSec)}
      aria-valuetext={formatMediaTime(displayedSec)}
      data-interactive
      onPointerEnter={() => setHovered(true)}
      onPointerLeave={() => setHovered(false)}
      onPointerDown={(event) => {
        if (disabled || durationSec <= 0 || event.button !== 0) return;
        event.preventDefault();
        event.stopPropagation();
        event.currentTarget.focus();
        event.currentTarget.setPointerCapture(event.pointerId);
        setScrubSec(secFromClientX(event.clientX));
      }}
      onPointerMove={(event) => {
        if (scrubSec === null) return;
        setScrubSec(secFromClientX(event.clientX));
      }}
      onPointerUp={(event) => {
        if (scrubSec === null) return;
        const targetSec = secFromClientX(event.clientX);
        setScrubSec(null);
        if (event.currentTarget.hasPointerCapture(event.pointerId)) {
          event.currentTarget.releasePointerCapture(event.pointerId);
        }
        onSeek(targetSec);
      }}
      onPointerCancel={() => setScrubSec(null)}
      onKeyDown={(event) => {
        if (disabled || durationSec <= 0) return;
        let next: number | null = null;
        if (event.key === "ArrowLeft" || event.key === "ArrowDown") next = currentSec - 5;
        else if (event.key === "ArrowRight" || event.key === "ArrowUp") next = currentSec + 5;
        else if (event.key === "Home") next = 0;
        else if (event.key === "End") next = durationSec;
        if (next === null) return;
        event.preventDefault();
        event.stopPropagation();
        onSeek(Math.max(0, Math.min(durationSec, next)));
      }}
      className={clsx(
        "relative flex h-5 min-w-0 flex-1 items-center select-none touch-none rounded-xs focus-visible:outline-2 focus-visible:outline-accent",
        disabled || durationSec <= 0 ? "cursor-default opacity-60" : "cursor-pointer",
      )}
    >
      <div
        className={clsx(
          "relative h-1.5 w-full overflow-hidden rounded-xs",
          variant === "overlay" ? "bg-white/25" : "border border-line bg-surface-muted",
        )}
      >
        <div
          className={clsx("h-full rounded-xs", variant === "overlay" ? "bg-white" : "bg-accent")}
          style={{ width: `${pct}%` }}
        />
      </div>
      <div
        className={clsx(
          "pointer-events-none absolute top-1/2 h-3 w-3 -translate-x-1/2 -translate-y-1/2 rounded-xs border shadow-xs transition-opacity",
          variant === "overlay" ? "border-black/30 bg-white" : "border-line-strong bg-surface",
          scrubSec !== null || hovered ? "opacity-100" : "opacity-0",
        )}
        style={{ left: `${pct}%` }}
      />
    </div>
  );
}

export interface VolumeSliderProps {
  volume: number;
  muted: boolean;
  variant?: "surface" | "overlay";
  onToggleMute: () => void;
  onVolumeChange: (volume: number) => void;
  onPopoverOpenChange?: (open: boolean) => void;
}

export function VolumeControl({
  volume,
  muted,
  variant = "surface",
  onToggleMute,
  onVolumeChange,
  onPopoverOpenChange,
}: VolumeSliderProps) {
  const buttonRef = useRef<HTMLButtonElement | null>(null);
  const inlineSliderRef = useRef<HTMLDivElement | null>(null);
  const verticalSliderRef = useRef<HTMLDivElement | null>(null);
  const closeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const hoveredTriggerRef = useRef(false);
  const hoveredPopoverRef = useRef(false);
  const [draggingInline, setDraggingInline] = useState(false);
  const [draggingPopover, setDraggingPopover] = useState(false);
  const [popoverPos, setPopoverPos] = useState<{ left: number; bottom: number } | null>(null);

  const effective = muted ? 0 : volume;
  const pct = Math.round(effective * 100);
  const VolumeIcon = effective === 0 ? VolumeX : effective < 0.5 ? Volume1 : Volume2;

  const clearCloseTimer = useCallback(() => {
    if (closeTimerRef.current !== null) {
      clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }
  }, []);

  const openPopoverIfNarrow = useCallback(() => {
    clearCloseTimer();
    const inlineEl = inlineSliderRef.current;
    if (inlineEl && window.getComputedStyle(inlineEl).display !== "none") return;
    const rect = buttonRef.current?.getBoundingClientRect();
    if (!rect) return;
    const center = Math.max(20, Math.min(window.innerWidth - 20, rect.left + rect.width / 2));
    setPopoverPos({ left: center, bottom: window.innerHeight - rect.top });
  }, [clearCloseTimer]);

  const scheduleClosePopover = useCallback(() => {
    clearCloseTimer();
    closeTimerRef.current = setTimeout(() => {
      if (!hoveredTriggerRef.current && !hoveredPopoverRef.current && !draggingPopover) {
        setPopoverPos(null);
      }
    }, 100);
  }, [clearCloseTimer, draggingPopover]);

  useEffect(() => {
    return () => clearCloseTimer();
  }, [clearCloseTimer]);

  useEffect(() => {
    onPopoverOpenChange?.(popoverPos !== null);
  }, [onPopoverOpenChange, popoverPos]);

  useEffect(() => {
    if (popoverPos === null) return;
    const onResize = () => setPopoverPos(null);
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setPopoverPos(null);
    };
    window.addEventListener("resize", onResize);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("resize", onResize);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [popoverPos]);

  const volFromClientX = (clientX: number): number => {
    const rect = inlineSliderRef.current?.getBoundingClientRect();
    if (!rect || rect.width <= 0) return effective;
    return Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
  };

  const volFromClientY = (clientY: number): number => {
    const rect = verticalSliderRef.current?.getBoundingClientRect();
    if (!rect || rect.height <= 0) return effective;
    return 1 - Math.max(0, Math.min(1, (clientY - rect.top) / rect.height));
  };

  const handleVolumeKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    let next: number | null = null;
    if (event.key === "ArrowLeft" || event.key === "ArrowDown") next = effective - 0.1;
    else if (event.key === "ArrowRight" || event.key === "ArrowUp") next = effective + 0.1;
    else if (event.key === "Home") next = 0;
    else if (event.key === "End") next = 1;
    if (next === null) return;
    event.preventDefault();
    event.stopPropagation();
    onVolumeChange(Math.max(0, Math.min(1, next)));
  };

  return (
    <div className="flex shrink-0 items-center gap-1" data-interactive>
      <button
        ref={buttonRef}
        type="button"
        onMouseEnter={() => {
          hoveredTriggerRef.current = true;
          openPopoverIfNarrow();
        }}
        onMouseLeave={() => {
          hoveredTriggerRef.current = false;
          scheduleClosePopover();
        }}
        onClick={(event) => {
          event.stopPropagation();
          onToggleMute();
        }}
        aria-label={muted || volume === 0 ? "Unmute" : "Mute"}
        className={clsx(
          "inline-flex shrink-0 cursor-pointer items-center justify-center rounded-xs transition-colors",
          variant === "overlay"
            ? "h-6 w-6 text-white/90 hover:bg-white/15 hover:text-white"
            : "h-7 w-7 border border-line bg-surface text-ink-soft hover:bg-surface-muted hover:text-ink",
        )}
      >
        <VolumeIcon size={13} aria-hidden />
      </button>
      <div
        ref={inlineSliderRef}
        role="slider"
        tabIndex={0}
        aria-label={`Volume ${pct}%`}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={pct}
        onPointerDown={(event) => {
          if (event.button !== 0) return;
          event.preventDefault();
          event.stopPropagation();
          event.currentTarget.focus();
          event.currentTarget.setPointerCapture(event.pointerId);
          setDraggingInline(true);
          onVolumeChange(volFromClientX(event.clientX));
        }}
        onPointerMove={(event) => {
          if (!draggingInline) return;
          onVolumeChange(volFromClientX(event.clientX));
        }}
        onPointerUp={(event) => {
          if (!draggingInline) return;
          setDraggingInline(false);
          if (event.currentTarget.hasPointerCapture(event.pointerId)) {
            event.currentTarget.releasePointerCapture(event.pointerId);
          }
          onVolumeChange(volFromClientX(event.clientX));
        }}
        onPointerCancel={() => setDraggingInline(false)}
        onKeyDown={handleVolumeKeyDown}
        className="relative hidden h-5 w-11 cursor-pointer items-center select-none touch-none rounded-xs @[280px]:flex focus-visible:outline-2 focus-visible:outline-accent"
      >
        <div
          className={clsx(
            "relative h-1 w-full overflow-hidden rounded-xs",
            variant === "overlay" ? "bg-white/25" : "border border-line bg-surface-muted",
          )}
        >
          <div
            className={clsx("h-full rounded-xs", variant === "overlay" ? "bg-white" : "bg-accent")}
            style={{ width: `${pct}%` }}
          />
        </div>
        <div
          className={clsx(
            "pointer-events-none absolute top-1/2 h-2.5 w-2.5 -translate-x-1/2 -translate-y-1/2 rounded-xs border shadow-xs",
            variant === "overlay" ? "border-black/30 bg-white" : "border-line-strong bg-surface",
          )}
          style={{ left: `${pct}%` }}
        />
      </div>

      {popoverPos !== null
        ? createPortal(
            <div
              data-interactive
              style={{ left: popoverPos.left, bottom: popoverPos.bottom }}
              className="fixed z-[70] -translate-x-1/2 pb-1.5"
              onMouseEnter={() => {
                hoveredPopoverRef.current = true;
                clearCloseTimer();
              }}
              onMouseLeave={() => {
                hoveredPopoverRef.current = false;
                scheduleClosePopover();
              }}
              onPointerDown={(event) => event.stopPropagation()}
            >
              <div
                className={clsx(
                  "rounded-sm border p-2 shadow-md",
                  variant === "overlay"
                    ? "border-white/20 bg-black/85 text-white"
                    : "border-line bg-surface text-ink",
                )}
              >
                <div
                  ref={verticalSliderRef}
                  role="slider"
                  tabIndex={0}
                  aria-label={`Volume ${pct}%`}
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-valuenow={pct}
                  onPointerDown={(event) => {
                    if (event.button !== 0) return;
                    event.preventDefault();
                    event.stopPropagation();
                    event.currentTarget.focus();
                    event.currentTarget.setPointerCapture(event.pointerId);
                    setDraggingPopover(true);
                    onVolumeChange(volFromClientY(event.clientY));
                  }}
                  onPointerMove={(event) => {
                    if (!draggingPopover) return;
                    onVolumeChange(volFromClientY(event.clientY));
                  }}
                  onPointerUp={(event) => {
                    if (!draggingPopover) return;
                    setDraggingPopover(false);
                    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
                      event.currentTarget.releasePointerCapture(event.pointerId);
                    }
                    onVolumeChange(volFromClientY(event.clientY));
                    if (!hoveredTriggerRef.current && !hoveredPopoverRef.current) {
                      setPopoverPos(null);
                    }
                  }}
                  onPointerCancel={() => {
                    setDraggingPopover(false);
                    if (!hoveredTriggerRef.current && !hoveredPopoverRef.current) {
                      setPopoverPos(null);
                    }
                  }}
                  onKeyDown={handleVolumeKeyDown}
                  className="relative flex h-16 w-4 cursor-pointer justify-center select-none touch-none rounded-xs focus-visible:outline-2 focus-visible:outline-accent"
                >
                  <div
                    className={clsx(
                      "relative h-full w-1.5 overflow-hidden rounded-xs",
                      variant === "overlay" ? "bg-white/25" : "border border-line bg-surface-muted",
                    )}
                  >
                    <div
                      className={clsx(
                        "absolute inset-x-0 bottom-0 rounded-xs",
                        variant === "overlay" ? "bg-white" : "bg-accent",
                      )}
                      style={{ height: `${pct}%` }}
                    />
                  </div>
                  <div
                    className={clsx(
                      "pointer-events-none absolute left-1/2 h-3 w-3 -translate-x-1/2 translate-y-1/2 rounded-xs border shadow-xs",
                      variant === "overlay" ? "border-black/30 bg-white" : "border-line-strong bg-surface",
                    )}
                    style={{ bottom: `${pct}%` }}
                  />
                </div>
              </div>
            </div>,
            document.body,
          )
        : null}
    </div>
  );
}

export function PlayPauseButton({
  playing,
  disabled,
  variant = "surface",
  onClick,
}: {
  playing: boolean;
  disabled?: boolean;
  variant?: "surface" | "overlay";
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={(event) => {
        event.stopPropagation();
        onClick();
      }}
      title={playing ? "Pause" : "Play"}
      aria-label={playing ? "Pause" : "Play"}
      className={clsx(
        "inline-flex shrink-0 cursor-pointer items-center justify-center rounded-xs transition-colors disabled:cursor-not-allowed disabled:opacity-50",
        variant === "overlay"
          ? "h-6 w-6 text-white/95 hover:bg-white/15 hover:text-white"
          : "h-7 w-7 border border-line bg-surface text-ink hover:bg-surface-muted",
      )}
    >
      {playing ? <Pause size={13} aria-hidden /> : <Play size={13} aria-hidden />}
    </button>
  );
}
