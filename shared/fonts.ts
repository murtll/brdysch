// Font presets available for text elements. Stacks are system-only (no bundled web fonts):
// imported UniDraw/Miro font names are mapped onto the closest preset.

export type FontFamilyId = "sans" | "serif" | "mono" | "condensed" | "handwriting" | "display";

export interface FontFamilyPreset {
  id: FontFamilyId;
  label: string;
  /** CSS font-family stack. Keep in sync with the canvas text measurer. */
  stack: string;
}

export const DEFAULT_FONT_FAMILY: FontFamilyId = "sans";

export const FONT_FAMILIES: readonly FontFamilyPreset[] = [
  {
    id: "sans",
    label: "Sans",
    stack: 'ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, Helvetica, Arial, sans-serif',
  },
  { id: "serif", label: "Serif", stack: 'Georgia, "Times New Roman", Times, serif' },
  {
    id: "mono",
    label: "Mono",
    stack: 'ui-monospace, SFMono-Regular, Menlo, Consolas, "Liberation Mono", monospace',
  },
  { id: "condensed", label: "Condensed", stack: '"Arial Narrow", "Helvetica Neue", Impact, sans-serif' },
  { id: "handwriting", label: "Handwriting", stack: '"Bradley Hand", "Segoe Print", "Comic Sans MS", cursive' },
  { id: "display", label: "Display", stack: 'Impact, "Arial Black", "Helvetica Neue", sans-serif' },
];

const FAMILY_IDS = new Set<string>(FONT_FAMILIES.map((preset) => preset.id));

export function isFontFamilyId(value: unknown): value is FontFamilyId {
  return typeof value === "string" && FAMILY_IDS.has(value);
}

export function fontFamilyStack(id: FontFamilyId | undefined): string {
  const preset = FONT_FAMILIES.find((family) => family.id === (id ?? DEFAULT_FONT_FAMILY));
  return (preset ?? FONT_FAMILIES[0])?.stack ?? FONT_FAMILIES[0]?.stack ?? "sans-serif";
}

const KEYWORDS: { family: FontFamilyId; words: string[] }[] = [
  { family: "handwriting", words: ["caveat", "great vibes", "hand", "script", "comic", "bradley", "pacifico"] },
  { family: "display", words: ["dela gothic", "display", "impact", "bangers", "fredoka", "graduate"] },
  { family: "condensed", words: ["narrow", "condensed", "oswald", "compress"] },
  { family: "mono", words: ["mono", "code", "courier", "consolas", "menlo"] },
  { family: "serif", words: ["serif", "georgia", "times", "garamond", "baskerville", "cambria", "merriweather"] },
];

/** Maps an arbitrary font-family name (UniDraw `tff` or Miro `ffn`) onto the closest preset. */
export function fontFamilyFromName(name: string | undefined | null): FontFamilyId {
  if (typeof name !== "string" || name.trim().length === 0) return DEFAULT_FONT_FAMILY;
  const normalized = name.toLowerCase();
  for (const entry of KEYWORDS) {
    for (const word of entry.words) {
      if (normalized.includes(word)) return entry.family;
    }
  }
  // Neue Haas Unica, T-Bank Sans, Inter, Roboto, IBM Plex Sans, Noto Sans, Helvetica, Arial…
  return DEFAULT_FONT_FAMILY;
}

/** UniDraw serialises the primary family as the first comma-separated entry, e.g. "Neue Haas Unica, Segoe UI Emoji". */
export function fontFamilyFromUniDraw(tff: unknown): FontFamilyId {
  if (typeof tff !== "string") return DEFAULT_FONT_FAMILY;
  return fontFamilyFromName(tff.split(",")[0] ?? "");
}

/** Reads Miro's `ffn` key from its parsed style object. */
export function fontFamilyFromMiro(ffn: unknown): FontFamilyId {
  return typeof ffn === "string" ? fontFamilyFromName(ffn) : DEFAULT_FONT_FAMILY;
}
