// Shared playback sync: the teacher controls an audio/video element, everyone else follows the
// element's `data.playback` ({playing, positionMs, startedAt}) using the server clock.

import { useEffect, useRef, type RefObject } from "react";
import type { ElementPatch } from "@shared/types";
import type { MediaData } from "@shared/types";
import { can } from "@shared/permissions";
import { useBoardStore } from "@/store/boardStore";

export interface MediaSyncElement {
  id: string;
  data: MediaData;
}

export function useMediaSync(
  element: MediaSyncElement,
  ref: RefObject<HTMLMediaElement | null>,
): {
  isController: boolean;
  onPlay: () => void;
  onPause: () => void;
  onSeeked: () => void;
  onEnded: () => void;
} {
  const controller = useBoardStore((s) => can(s.role, "widget:control"));
  const applyingRef = useRef(false);
  const playback = element.data.playback;
  const playbackKey = playback
    ? `${playback.playing}:${playback.startedAt}:${playback.positionMs}`
    : "none";

  const patchPlayback = (next: { playing: boolean; positionMs: number; startedAt: number }) => {
    const store = useBoardStore.getState();
    if (store.connection !== "online") return;
    store.patchElement(element.id, {
      data: { playback: next },
    } as ElementPatch);
  };

  // Followers apply the shared state; the controller is the source and must not echo it back.
  useEffect(() => {
    if (controller) return;
    const node = ref.current;
    if (!node) return;
    const sync = () => {
      if (playback === undefined) return;
      const now = useBoardStore.getState().serverNow();
      const targetMs = playback.playing
        ? playback.positionMs + Math.max(0, now - playback.startedAt)
        : playback.positionMs;
      const targetSec = Math.max(0, targetMs / 1000);
      applyingRef.current = true;
      try {
        if (Number.isFinite(node.duration) && Math.abs(node.currentTime - targetSec) > 0.35) {
          node.currentTime = targetSec;
        }
        if (playback.playing) {
          void node.play().catch(() => {
            // Autoplay may be blocked until the student interacts with the page.
          });
        } else if (!node.paused) {
          node.pause();
        }
      } finally {
        applyingRef.current = false;
      }
    };
    sync();
  }, [controller, playbackKey, playback, ref]);

  const onPlay = () => {
    if (!controller || applyingRef.current) return;
    const node = ref.current;
    if (!node) return;
    patchPlayback({
      playing: true,
      positionMs: Math.round(node.currentTime * 1000),
      startedAt: useBoardStore.getState().serverNow(),
    });
  };

  const onPause = () => {
    if (!controller || applyingRef.current) return;
    const node = ref.current;
    if (!node) return;
    patchPlayback({
      playing: false,
      positionMs: Math.round(node.currentTime * 1000),
      startedAt: 0,
    });
  };

  const onSeeked = () => {
    if (!controller || applyingRef.current) return;
    const node = ref.current;
    if (!node) return;
    patchPlayback({
      playing: !node.paused,
      positionMs: Math.round(node.currentTime * 1000),
      startedAt: node.paused ? 0 : useBoardStore.getState().serverNow(),
    });
  };

  const onEnded = () => {
    if (!controller) return;
    patchPlayback({ playing: false, positionMs: 0, startedAt: 0 });
  };

  return { isController: controller, onPlay, onPause, onSeeked, onEnded };
}
