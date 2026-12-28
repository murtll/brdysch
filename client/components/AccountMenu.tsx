import { clsx } from "clsx";
import { Briefcase, ChevronDown, Layers, Settings, SquareArrowOutUpRight } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Avatar } from "@/components/Avatar";
import { useAuthStore } from "@/store/authStore";

export interface AccountMenuProps {
  variant: "user" | "icon";
  openAppsInNewTab?: boolean;
}

const ITEM_CLASS =
  "flex w-full cursor-pointer items-center gap-2 rounded-xs px-2 py-1.5 text-left text-[13px] text-ink-soft hover:bg-surface-muted hover:text-ink";

export function AccountMenu({ variant, openAppsInNewTab = false }: AccountMenuProps) {
  const user = useAuthStore((s) => s.user);
  const idUrl = useAuthStore((s) => s.idUrl);
  const officeUrl = useAuthStore((s) => s.officeUrl);
  const cardsUrl = useAuthStore((s) => s.cardsUrl);
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target;
      if (target instanceof Node && !containerRef.current?.contains(target)) {
        setOpen(false);
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    document.addEventListener("pointerdown", onPointerDown, true);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown, true);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  if (variant === "user" && !user) return null;

  const accountHref = idUrl ? `${idUrl}/account?back=${encodeURIComponent(window.location.href)}` : "#";
  const officeHref = officeUrl || "https://office.brdysch.online";
  const cardsHref = cardsUrl || "https://cards.brdysch.online";
  const appTargetProps = openAppsInNewTab ? { target: "_blank", rel: "noopener noreferrer" } : {};

  return (
    <div ref={containerRef} className="relative">
      {variant === "user" && user ? (
        <button
          type="button"
          onClick={() => setOpen((prev) => !prev)}
          aria-haspopup="menu"
          aria-expanded={open}
          title="Account & apps"
          className={clsx(
            "flex cursor-pointer items-center gap-2 rounded-sm px-1.5 py-1 text-[13px] text-ink-soft hover:bg-surface-muted hover:text-ink",
            open && "bg-surface-muted text-ink",
          )}
        >
          <Avatar name={user.name} src={user.avatarUrl} colorKey={user.id} size="sm" />
          <span className="max-w-[160px] truncate">{user.name}</span>
          <ChevronDown size={13} className="text-ink-muted" aria-hidden="true" />
        </button>
      ) : (
        <button
          type="button"
          onClick={() => setOpen((prev) => !prev)}
          aria-haspopup="menu"
          aria-expanded={open}
          title="Account & apps"
          aria-label="Account and apps"
          className={
            open
              ? "inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded border border-accent/40 bg-accent-soft text-accent-ink shadow-xs"
              : "inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded border border-line bg-surface text-ink-soft shadow-xs hover:bg-surface-muted hover:text-ink"
          }
        >
          <SquareArrowOutUpRight size={15} aria-hidden="true" />
        </button>
      )}

      {open ? (
        <div
          role="menu"
          className="absolute right-0 top-full z-40 mt-1.5 w-48 rounded-sm border border-line bg-surface p-1 shadow-md"
        >
          <a
            href={accountHref}
            role="menuitem"
            onClick={() => setOpen(false)}
            className={ITEM_CLASS}
          >
            <Settings size={14} className="shrink-0 text-ink-muted" aria-hidden="true" />
            <span>Account settings</span>
          </a>
          <div className="my-1 h-px bg-line" role="separator" />
          <a
            href={officeHref}
            role="menuitem"
            onClick={() => setOpen(false)}
            {...appTargetProps}
            className={ITEM_CLASS}
          >
            <Briefcase size={14} className="shrink-0 text-ink-muted" aria-hidden="true" />
            <span>Brdysch Office</span>
            <SquareArrowOutUpRight size={12} className="ml-auto shrink-0 text-ink-faint" aria-hidden="true" />
          </a>
          <a
            href={cardsHref}
            role="menuitem"
            onClick={() => setOpen(false)}
            {...appTargetProps}
            className={ITEM_CLASS}
          >
            <Layers size={14} className="shrink-0 text-ink-muted" aria-hidden="true" />
            <span>Brdysch Cards</span>
            <SquareArrowOutUpRight size={12} className="ml-auto shrink-0 text-ink-faint" aria-hidden="true" />
          </a>
        </div>
      ) : null}
    </div>
  );
}
