import { presenceColor } from "@shared/constants";
import { X } from "lucide-react";
import { useEffect } from "react";
import { Avatar } from "@/components/Avatar";
import { useAuthStore } from "@/store/authStore";
import { usePresenceStore } from "@/store/presenceStore";
import { useUiStore } from "@/store/uiStore";

export function ParticipantsPanel() {
  const open = useUiStore((s) => s.participantsOpen);
  const setOpen = useUiStore((s) => s.setParticipantsOpen);
  const self = useAuthStore((s) => s.user);
  const peers = usePresenceStore((s) => s.peers);
  const selfConnectionId = usePresenceStore((s) => s.selfConnectionId);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, setOpen]);

  if (!open) return null;

  const rows = Object.values(peers).sort((a, b) => a.name.localeCompare(b.name));
  const selfListed = selfConnectionId !== null && rows.some((peer) => peer.connectionId === selfConnectionId);
  const total = rows.length + (self && !selfListed ? 1 : 0);

  return (
    <aside
      role="complementary"
      aria-label="Participants"
      className="absolute right-3 top-3 z-40 w-64 overflow-hidden rounded-md border border-line bg-surface shadow-lg"
    >
      <header className="flex items-center justify-between border-b border-line px-3 py-2">
        <h2 className="text-[13px] font-semibold text-ink">
          Online · {total}
        </h2>
        <button
          type="button"
          aria-label="Close participants"
          onClick={() => setOpen(false)}
          className="cursor-pointer rounded-sm p-0.5 text-ink-muted hover:bg-surface-muted hover:text-ink"
        >
          <X size={14} />
        </button>
      </header>
      <ul className="max-h-80 overflow-y-auto py-1">
        {self ? (
          <li className="flex items-center gap-2 px-3 py-1.5">
            <Avatar name={self.name} src={self.avatarUrl} colorKey={self.id} size="xs" />
            <span className="min-w-0 flex-1 truncate text-[13px] text-ink">{self.name}</span>
            <span className="rounded-pill bg-surface-muted px-1.5 py-0.5 text-[10px] font-medium uppercase text-ink-muted">
              you
            </span>
          </li>
        ) : null}
        {rows.map((peer) => {
          const isSelf = peer.connectionId === selfConnectionId;
          return (
            <li key={peer.connectionId} className="flex items-center gap-2 px-3 py-1.5">
              <Avatar name={peer.name} src={peer.avatarUrl} colorKey={peer.userId} size="xs" />
              <span className="min-w-0 flex-1 truncate text-[13px] text-ink">{peer.name}</span>
              <span
                aria-hidden="true"
                className="h-2 w-2 rounded-pill"
                style={{ backgroundColor: peer.color || presenceColor(peer.userId) }}
              />
              {isSelf ? (
                <span className="rounded-pill bg-surface-muted px-1.5 py-0.5 text-[10px] font-medium uppercase text-ink-muted">
                  you
                </span>
              ) : null}
            </li>
          );
        })}
        {total === 0 ? <li className="px-3 py-4 text-[13px] text-ink-muted">Only you are here.</li> : null}
      </ul>
    </aside>
  );
}
