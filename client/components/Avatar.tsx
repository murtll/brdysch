import { presenceColor } from "@shared/constants";
import { clsx } from "clsx";
import { initials } from "@/lib/format";

export interface AvatarProps {
  name: string;
  /** Stable id used for the colour, so a user keeps the same swatch everywhere. */
  colorKey?: string;
  size?: "xs" | "sm" | "md";
  className?: string;
}

const SIZE_CLASS = {
  xs: "h-6 w-6 text-[10px]",
  sm: "h-7 w-7 text-[11px]",
  md: "h-9 w-9 text-[13px]",
} as const;

export function Avatar({ name, colorKey, size = "sm", className }: AvatarProps) {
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
