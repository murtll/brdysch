// Board canvas background: an optional custom colour plus a pattern overlay (grid, ruled lines or
// dots). Pure so both the server (validation) and the client (rendering) share one contract.

import { isColor, normalizeColor } from "./color";

export type BackgroundPattern = "none" | "dots" | "grid" | "lines";

export const BACKGROUND_PATTERNS: readonly BackgroundPattern[] = ["none", "dots", "grid", "lines"];

export interface BoardBackground {
  /** Custom canvas colour; absent means the theme's default canvas colour. */
  color?: string;
  pattern: BackgroundPattern;
}

/** World-space spacing between pattern marks; also the base cell size of the grid/ruling. */
export const BACKGROUND_CELL = 24;

export const DEFAULT_BACKGROUND: BoardBackground = { pattern: "none" };

const HEX_ONLY_RE = /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i;

/** Strips alpha so a custom background is always an opaque hex colour. */
export function opaqueColor(value: string): string | null {
  if (!isColor(value)) return null;
  const normalized = normalizeColor(value);
  const rgb = normalized.slice(0, 7);
  return HEX_ONLY_RE.test(rgb) ? rgb : null;
}

export function isBackgroundPattern(value: unknown): value is BackgroundPattern {
  return value === "none" || value === "dots" || value === "grid" || value === "lines";
}

/** Validates untrusted input into a stored background; invalid fields fall back to defaults. */
export function normalizeBoardBackground(value: unknown): BoardBackground {
  if (typeof value !== "object" || value === null) return { ...DEFAULT_BACKGROUND };
  const source = value as Record<string, unknown>;
  const pattern = isBackgroundPattern(source["pattern"]) ? source["pattern"] : "none";
  const color = typeof source["color"] === "string" ? opaqueColor(source["color"]) : null;
  return color === null ? { pattern } : { color, pattern };
}

/** Perceived brightness 0..1 of an #rrggbb colour. */
function luminance(hex: string): number {
  const value = hex.length === 4
    ? hex.slice(1).split("").map((ch) => parseInt(`${ch}${ch}`, 16)).map((n) => n / 255)
    : [1, 3, 5].map((offset) => parseInt(hex.slice(offset, offset + 2), 16) / 255);
  const [r = 0, g = 0, b = 0] = value.map((channel) =>
    channel <= 0.03928 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4,
  );
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/**
 * Pattern line/dot colour: a translucent ink that contrasts with whatever canvas colour is behind
 * it (explicit board colour or the theme default). Dark backgrounds get light marks and vice versa.
 */
export function patternInk(background: BoardBackground, theme: "light" | "dark"): string {
  const base = background.color ?? (theme === "dark" ? "#101418" : "#eef2f6");
  const dark = luminance(base) < 0.45;
  return dark ? "rgba(255, 255, 255, 0.14)" : "rgba(15, 23, 42, 0.10)";
}

export interface PatternStyle {
  backgroundImage: string;
  backgroundSize: string;
  /** Screen-space offset for world origin (tx, ty) so the pattern pans and scales with content. */
  backgroundPosition: string;
}

function dotImage(ink: string): string {
  const svg = `<svg xmlns='http://www.w3.org/2000/svg' width='${BACKGROUND_CELL}' height='${BACKGROUND_CELL}'><circle cx='1.5' cy='1.5' r='1.5' fill='${ink}'/></svg>`;
  return `url("data:image/svg+xml,${encodeURIComponent(svg)}")`;
}

function gridImage(ink: string): string {
  const svg = `<svg xmlns='http://www.w3.org/2000/svg' width='${BACKGROUND_CELL}' height='${BACKGROUND_CELL}'><path d='M ${BACKGROUND_CELL} 0 H 0 V ${BACKGROUND_CELL}' fill='none' stroke='${ink}' stroke-width='1'/></svg>`;
  return `url("data:image/svg+xml,${encodeURIComponent(svg)}")`;
}

function linesImage(ink: string): string {
  const svg = `<svg xmlns='http://www.w3.org/2000/svg' width='${BACKGROUND_CELL}' height='${BACKGROUND_CELL}'><path d='M 0 ${BACKGROUND_CELL} H ${BACKGROUND_CELL}' fill='none' stroke='${ink}' stroke-width='1'/></svg>`;
  return `url("data:image/svg+xml,${encodeURIComponent(svg)}")`;
}

/**
 * CSS background for the pattern layer. The SVG cell is drawn at one world unit and scaled by the
 * viewport zoom so cells stay world-anchored; `tx`/`ty` align the pattern with world origin.
 */
export function patternStyle(
  background: BoardBackground,
  theme: "light" | "dark",
  viewport: { tx: number; ty: number; k: number },
): PatternStyle | null {
  if (background.pattern === "none") return null;
  const ink = patternInk(background, theme);
  const image =
    background.pattern === "dots" ? dotImage(ink) : background.pattern === "grid" ? gridImage(ink) : linesImage(ink);
  const cell = BACKGROUND_CELL * viewport.k;
  return {
    backgroundImage: image,
    backgroundSize: `${cell}px ${cell}px`,
    backgroundPosition: `${viewport.tx}px ${viewport.ty}px`,
  };
}
