import { clsx } from "clsx";
import { Lock } from "lucide-react";
import type { ComponentPropsWithoutRef } from "react";

// The grey "locked" cover over a locked element or group: dashed frame, lock icon and label.
export function LockedCover({ style, className, ...rest }: ComponentPropsWithoutRef<"div">) {
  return (
    <div
      {...rest}
      className={clsx(
        "pointer-events-none absolute flex flex-col items-center justify-center gap-1 rounded-md border border-dashed border-line-strong bg-surface/40 text-ink-muted",
        className,
      )}
      style={style}
    >
      <Lock size={18} aria-hidden />
      <span className="text-[11px] font-medium uppercase tracking-wide">Locked</span>
    </div>
  );
}
