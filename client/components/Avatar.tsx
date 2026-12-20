import { presenceColor } from "@shared/constants";
import { clsx } from "clsx";
import { useEffect, useState } from "react";
import { initials } from "@/lib/format";

export interface AvatarProps {
  name: string;
  /** Stable id used for the colour, so a user keeps the same swatch everywhere. */
  colorKey?: string;
  /** Uploaded profile image; falls back to initials when missing or when it fails to load. */
  src?: string | null;
  size?: "xs" | "sm" | "md";
  className?: string;
}

const SIZE_CLASS = {
  xs: "h-6 w-6 text-[10px]",
  sm: "h-7 w-7 text-[11px]",
  md: "h-9 w-9 text-[13px]",
} as const;

export function Avatar({ name, colorKey, src, size = "sm", className }: AvatarProps) {
  const [failed, setFailed] = useState(false);
  useEffect(() => setFailed(false), [src]);

  if (src && !failed) {
    return (
      <span
        title={name}
        className={clsx(
          "inline-flex select-none items-center justify-center overflow-hidden rounded-pill bg-surface-muted",
          SIZE_CLASS[size],
          className,
        )}
      >
        <img
          src={src}
          alt=""
          draggable={false}
          className="h-full w-full object-cover"
          onError={() => setFailed(true)}
        />
      </span>
    );
  }
  return (
    <span
      title={name}
      className={clsx(
        "inline-flex select-none items-center justify-center rounded-pill font-semibold text-white",
        SIZE_CLASS[size],
        className,
      )}
      style={{ backgroundColor: presenceColor(colorKey ?? name) }}
    >
      {initials(name)}
    </span>
  );
}
