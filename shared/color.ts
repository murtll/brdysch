// Colours are hex strings with an optional alpha channel: #rgb, #rgba, #rrggbb, #rrggbbaa.
// Alpha is an attribute of the colour itself, so every colour field, swatch and the colour history
// carry it without a separate opacity property. Pure, no DOM.

const HEX_COLOR_RE = /^#(?:[0-9a-f]{3}|[0-9a-f]{4}|[0-9a-f]{6}|[0-9a-f]{8})$/i;

export function isColor(value: string): boolean {
  return HEX_COLOR_RE.test(value);
}

/** Lower-case #rrggbb, or #rrggbbaa when the colour is not fully opaque; invalid input returns "". */
export function normalizeColor(value: string): string {
  if (!isColor(value)) return "";
  const hex = value.slice(1).toLowerCase();
  const rgb = hex.length <= 4
    ? hex.slice(0, 3).split("").map((ch) => `${ch}${ch}`).join("")
    : hex.slice(0, 6);
  const alpha = hex.length === 4 ? `${hex[3]}${hex[3]}` : hex.length === 8 ? hex.slice(6) : "ff";
  return alpha === "ff" ? `#${rgb}` : `#${rgb}${alpha}`;
}

/** Alpha channel of a hex colour (0..1); opaque when the colour has none. */
export function colorAlpha(value: string): number {
  const normalized = normalizeColor(value);
  if (normalized.length !== 9) return 1;
  return parseInt(normalized.slice(7, 9), 16) / 255;
}

/** Same RGB with a new alpha (0..1); alpha 1 drops the channel so opaque colours stay #rrggbb. */
export function withAlpha(value: string, alpha: number): string {
  const normalized = normalizeColor(value);
  if (normalized === "") return "";
  const clamped = Number.isFinite(alpha) ? Math.min(1, Math.max(0, alpha)) : 1;
  const byte = Math.round(clamped * 255);
  const rgb = normalized.slice(0, 7);
  return byte >= 255 ? rgb : `${rgb}${byte.toString(16).padStart(2, "0")}`;
}

/** CSS colour usable in inline styles and SVG attributes (the hex forms are valid CSS). */
export function cssColor(value: string, fallback = "transparent"): string {
  return normalizeColor(value) || fallback;
}
