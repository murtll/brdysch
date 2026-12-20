// A colour chip. Opaque colours fill the whole square; an alpha colour is split diagonally:
// the colour on one half and a grey checkerboard (no background) on the other, so translucency
// reads at a glance and the alpha value is never hidden by whatever sits under the swatch.

import { colorAlpha, cssColor } from "@shared/color";
import { clsx } from "clsx";

export interface ColorSwatchProps {
  color: string;
  /** Border/selection classes the callers already apply (size, ring, border). */
  className?: string;
  /** Show the alpha split; off for the plain palette chips that carry no alpha. */
  showAlpha?: boolean;
}

const CHECKER =
  "repeating-conic-gradient(#d4d4d8 0% 25%, #ffffff 0% 50%) 50% / 6px 6px";

export function ColorSwatch({ color, className, showAlpha = true }: ColorSwatchProps) {
  const translucent = showAlpha && colorAlpha(color) < 1;
  if (!translucent) return <span className={clsx("block", className)} style={{ backgroundColor: cssColor(color, "transparent") }} />;
  return (
    <span
      className={clsx("relative block overflow-hidden", className)}
      style={{ backgroundColor: "#ffffff" }}
    >
      <span className="absolute inset-0" style={{ background: CHECKER }} />
      {/* The colour covers only the top-left triangle; the checkerboard shows through the rest. */}
      <span
        className="absolute inset-0"
        style={{
          backgroundColor: cssColor(color, "transparent"),
          clipPath: "polygon(0 0, 100% 0, 0 100%)",
        }}
      />
    </span>
  );
}
