// Font presets available for text elements. Every preset is a bundled open-source (SIL OFL 1.1)
// family with a system fallback; @font-face rules live in client/index.css and the woff2 files in
// public/fonts/<family>/. Imported font names that are not bundled are offered for mapping to one
// of these presets.

import type { FontFamilyId } from "./types";

export type { FontFamilyId };

export interface FontFamilyPreset {
  id: FontFamilyId;
  /** Family name shown in pickers. */
  label: string;
  /** Canonical lower-case family name matched against imported font names. */
  family: string;
  /** CSS font-family stack. Keep in sync with the canvas text measurer. */
  stack: string;
}

export const DEFAULT_FONT_FAMILY: FontFamilyId = "sans";

export const FONT_FAMILIES: readonly FontFamilyPreset[] = [
  {
    id: "sans",
    label: "Inter",
    family: "inter",
    stack: '"Inter", ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, Helvetica, Arial, sans-serif',
  },
  {
    id: "serif",
    label: "EB Garamond",
    family: "eb garamond",
    stack: '"EB Garamond", Georgia, "Times New Roman", Times, serif',
  },
  {
    id: "mono",
    label: "IBM Plex Mono",
    family: "ibm plex mono",
    stack: '"IBM Plex Mono", ui-monospace, SFMono-Regular, Menlo, Consolas, monospace',
  },
  {
    id: "condensed",
    label: "Oswald",
    family: "oswald",
    stack: '"Oswald", "Arial Narrow", "Helvetica Neue", Impact, sans-serif',
  },
  {
    id: "handwriting",
    label: "Caveat",
    family: "caveat",
    stack: '"Caveat", "Bradley Hand", "Segoe Print", "Comic Sans MS", cursive',
  },
  {
    id: "display",
    label: "Dela Gothic One",
    family: "dela gothic one",
    stack: '"Dela Gothic One", Impact, "Arial Black", "Helvetica Neue", sans-serif',
  },
];

const FAMILY_IDS = new Set<string>(FONT_FAMILIES.map((preset) => preset.id));

export function isFontFamilyId(value: unknown): value is FontFamilyId {
  return typeof value === "string" && FAMILY_IDS.has(value);
}

export function fontFamilyPreset(id: FontFamilyId | undefined): FontFamilyPreset {
  const preset = FONT_FAMILIES.find((family) => family.id === (id ?? DEFAULT_FONT_FAMILY));
  return preset ?? FONT_FAMILIES[0]!;
}

export function fontFamilyStack(id: FontFamilyId | undefined): string {
  return fontFamilyPreset(id).stack;
}

/** Exact matches: bundled family names plus generic CSS families and our own preset ids. */
const EXACT_MATCHES: Record<string, FontFamilyId> = {
  inter: "sans",
  "eb garamond": "serif",
  "ibm plex mono": "mono",
  "oswald": "condensed",
  "caveat": "handwriting",
  "dela gothic one": "display",
  // Generic CSS families.
  "sans-serif": "sans",
  "sans": "sans",
  "system-ui": "sans",
  "serif": "serif",
  "monospace": "mono",
  "mono": "mono",
  "cursive": "handwriting",
  "handwriting": "handwriting",
  "fantasy": "display",
  "display": "display",
  "condensed": "condensed",
};

/** Lower-cased primary family name from a CSS font-family list ("Inter, system-ui" → "inter"). */
export function primaryFamilyName(name: string | undefined | null): string {
  if (typeof name !== "string") return "";
  const first = name.split(",")[0] ?? "";
  return first.trim().replace(/^["']|["']$/g, "").toLowerCase();
}

/** The bundled preset matching this font name exactly, or null when the app has no such font. */
export function matchFontFamily(name: string | undefined | null): FontFamilyId | null {
  const primary = primaryFamilyName(name);
  if (primary.length === 0) return null;
  return EXACT_MATCHES[primary] ?? null;
}

const KEYWORDS: { family: FontFamilyId; words: string[] }[] = [
  { family: "handwriting", words: ["caveat", "great vibes", "hand", "script", "comic", "bradley", "pacifico"] },
  { family: "display", words: ["dela gothic", "display", "impact", "bangers", "fredoka", "graduate", "black"] },
  { family: "condensed", words: ["narrow", "condensed", "oswald", "compress"] },
  { family: "mono", words: ["mono", "code", "courier", "consolas", "menlo", "fira mono"] },
  { family: "serif", words: ["serif", "georgia", "times", "garamond", "baskerville", "cambria", "merriweather"] },
];

/** Closest bundled preset for a font name the app does not bundle; defaults to sans. */
export function suggestFontFamily(name: string | undefined | null): FontFamilyId {
  const primary = primaryFamilyName(name);
  if (primary.length === 0) return DEFAULT_FONT_FAMILY;
  const exact = EXACT_MATCHES[primary];
  if (exact !== undefined) return exact;
  for (const entry of KEYWORDS) {
    for (const word of entry.words) {
      if (primary.includes(word)) return entry.family;
    }
  }
  return DEFAULT_FONT_FAMILY;
}

/** UniDraw serialises the primary family first, e.g. "Neue Haas Unica, Segoe UI Emoji". */
export function fontFamilyFromUniDraw(tff: unknown): string {
  return typeof tff === "string" ? primaryFamilyName(tff) : "";
}

/** Miro stores the font family name in its compact style key `ffn`. */
export function fontFamilyFromMiro(ffn: unknown): string {
  return typeof ffn === "string" ? primaryFamilyName(ffn) : "";
}
