import { worldToScreen } from "@shared/canvas";
import { useEffect } from "react";
import { Avatar } from "@/components/Avatar";
import { pruneStaleCursors, usePresenceStore } from "@/store/presenceStore";
import { useAuthStore } from "@/store/authStore";
import { useUiStore } from "@/store/uiStore";
import { useViewportStore } from "@/store/viewportStore";

/** Remote cursors in screen space; stale cursors fade out after 30 s. */
export function PresenceLayer() {
  const peers = usePresenceStore((s) => s.peers);
  const selfConnectionId = usePresenceStore((s) => s.selfConnectionId);
  const tx = useViewportStore((s) => s.tx);
  const ty = useViewportStore((s) => s.ty);
  const k = useViewportStore((s) => s.k);

  useEffect(() => {
    const timer = window.setInterval(() => pruneStaleCursors(), 5000);
    return () => window.clearInterval(timer);
  }, []);

  const viewport = { tx, ty, k };

  return (
    <div className="pointer-events-none absolute inset-0 overflow-hidden" aria-hidden="true">
      {Object.values(peers).flatMap((peer) => {
        if (peer.connectionId === selfConnectionId) return [];
        if (peer.x === null || peer.y === null) return [];
        const point = worldToScreen(viewport, peer.x, peer.y);
        return [
          <div
            key={peer.connectionId}
            className="absolute flex items-start gap-1"
            style={{ left: point.x, top: point.y }}
          >
            <svg width="16" height="18" viewBox="0 0 16 18" className="drop-shadow-sm">
              <path
                d="M1 1 L1 15 L5 11.5 L8 17 L10.5 15.5 L7.5 10 L13 10 Z"
                fill={peer.color}
                stroke="white"
                strokeWidth="1.2"
              />
            </svg>
            <span
              className="mt-3 whitespace-nowrap rounded-pill px-1.5 py-0.5 text-[11px] font-medium text-white shadow-xs"
              style={{ backgroundColor: peer.color }}
            >
              {peer.name}
            </span>
          </div>,
        ];
      })}
    </div>
  );
}

/** Compact online-people stack; clicking opens the participants panel. */
export function PresenceAvatars({ max = 5 }: { max?: number }) {
  const self = useAuthStore((s) => s.user);
  const peers = usePresenceStore((s) => s.peers);
  const selfConnectionId = usePresenceStore((s) => s.selfConnectionId);
  const setParticipantsOpen = useUiStore((s) => s.setParticipantsOpen);

  const seen = new Set<string>();
  const others = Object.values(peers).filter((peer) => {
    if (peer.connectionId === selfConnectionId || peer.userId === self?.id) return false;
    if (seen.has(peer.userId)) return false;
    seen.add(peer.userId);
    return true;
  });
  const shown = others.slice(0, max);
  const overflow = others.length - shown.length;
  const total = others.length + (self ? 1 : 0);

  return (
    <button
      type="button"
      onClick={() => setParticipantsOpen(true)}
      aria-label={`${total} participant${total === 1 ? "" : "s"} online`}
      className="flex cursor-pointer items-center gap-1 rounded-pill border border-line bg-surface px-1.5 py-1 shadow-xs hover:bg-surface-muted"
    >
      {self ? <Avatar name={self.name} src={self.avatarUrl} colorKey={self.id} size="xs" /> : null}
      {shown.map((peer) => (
        <Avatar key={peer.userId} name={peer.name} src={peer.avatarUrl} colorKey={peer.userId} size="xs" />
      ))}
      {overflow > 0 ? <span className="px-1 text-[11px] text-ink-muted">+{overflow}</span> : null}
      {total === 0 ? <span className="px-1 text-[11px] text-ink-muted">No one</span> : null}
    </button>
  );
}
