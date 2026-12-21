// Colour helpers for imported boards: CSS / Miro integer colours → our hex form, plus opacity folding.

import { colorAlpha, isColor, normalizeColor, withAlpha } from "../color";
import { STICKY_COLORS } from "../constants";
import type { StickyColor } from "../types";

const NAMED_COLORS: Record<string, string> = {
  black: "#000000",
  white: "#ffffff",
  red: "#ff0000",
  green: "#008000",
  lime: "#00ff00",
  blue: "#0000ff",
  yellow: "#ffff00",
  orange: "#ffa500",
  purple: "#800080",
  gray: "#808080",
  grey: "#808080",
  silver: "#c0c0c0",
  maroon: "#800000",
  navy: "#000080",
  teal: "#008080",
  aqua: "#00ffff",
  cyan: "#00ffff",
  fuchsia: "#ff00ff",
  magenta: "#ff00ff",
  pink: "#ffc0cb",
  brown: "#a52a2a",
};

const RGB_RE = /^rgba?\(\s*([0-9.]+)\s*[,\s]\s*([0-9.]+)\s*[,\s]\s*([0-9.]+)(?:\s*[,/]\s*([0-9.]+%?))?\s*\)$/;

function byteHex(value: number): string {
  return Math.max(0, Math.min(255, Math.round(value))).toString(16).padStart(2, "0");
}

function parseAlpha(raw: string | undefined): number {
  if (raw === undefined) return 1;
  if (raw.endsWith("%")) return Math.max(0, Math.min(1, parseFloat(raw) / 100));
  return Math.max(0, Math.min(1, parseFloat(raw)));
}

/** Parses a CSS colour (`#rgb`, `#rrggbb[aa]`, `rgb()`, `rgba()`, a few names); transparent/none → null. */
export function parseCssColor(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const raw = value.trim().toLowerCase();
  if (raw.length === 0 || raw === "none" || raw === "transparent") return null;
  if (isColor(raw)) return normalizeColor(raw);
  const named = NAMED_COLORS[raw];
  if (named !== undefined) return named;
  const match = RGB_RE.exec(raw);
  if (!match) return null;
  const alpha = parseAlpha(match[4]);
  if (alpha <= 0) return null;
  const rgb = `#${byteHex(Number(match[1]))}${byteHex(Number(match[2]))}${byteHex(Number(match[3]))}`;
  return alpha >= 1 ? rgb : withAlpha(rgb, alpha);
}

/** Miro encodes colours as packed decimal sRGB ints; -1 (or out of range) means "no colour". */
export function miroColor(value: unknown): string | null {
  const numeric = typeof value === "string" && /^-?\d+$/.test(value.trim()) ? Number(value) : value;
  if (typeof numeric !== "number" || !Number.isInteger(numeric)) return null;
  if (numeric < 0 || numeric > 0xffffff) return null;
  return `#${numeric.toString(16).padStart(6, "0")}`;
}

/** Multiplies a colour's alpha by an element-wide opacity given as a 0..100 percentage. */
export function applyOpacityPercent(color: string | null, opacity: number | undefined): string | null {
  if (color === null || opacity === undefined || !Number.isFinite(opacity) || opacity >= 100) return color;
  const factor = Math.max(0, opacity) / 100;
  if (factor <= 0) return null;
  return withAlpha(color, colorAlpha(color) * factor);
}

function rgbOf(hex: string): [number, number, number] | null {
  const normalized = normalizeColor(hex);
  if (normalized.length < 7) return null;
  return [
    parseInt(normalized.slice(1, 3), 16),
    parseInt(normalized.slice(3, 5), 16),
    parseInt(normalized.slice(5, 7), 16),
  ];
}

const STICKY_RGB: { name: StickyColor; rgb: [number, number, number] }[] = (
  Object.entries(STICKY_COLORS) as [StickyColor, string][]
).flatMap(([name, hex]) => {
  const rgb = rgbOf(hex);
  return rgb === null ? [] : [{ name, rgb }];
});

/** Nearest of our six sticky presets; the exact fill still travels as `data.fill`. */
export function nearestStickyColor(color: string | null): StickyColor {
  if (color === null) return "yellow";
  const rgb = rgbOf(color);
  if (rgb === null) return "yellow";
  let best: StickyColor = "yellow";
  let bestDistance = Infinity;
  for (const preset of STICKY_RGB) {
    const distance =
      (rgb[0] - preset.rgb[0]) ** 2 + (rgb[1] - preset.rgb[1]) ** 2 + (rgb[2] - preset.rgb[2]) ** 2;
    if (distance < bestDistance) {
      bestDistance = distance;
      best = preset.name;
    }
  }
  return best;
}
