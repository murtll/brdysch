// Imported font names that do not match a bundled preset: collect them for a chooser step in the
// import dialog, then apply the user's choice to every element that used that font.

import { DEFAULT_FONT_FAMILY, matchFontFamily, type FontFamilyId } from "../fonts";
import type { ImportedBoard, ImportedElement } from "./types";

export interface UnmatchedImportFont {
  /** Lower-cased source family name as it appears in the file (e.g. "neue haas unica"). */
  name: string;
  /** Number of imported text/sticky elements using it. */
  count: number;
}

/** Family name that produced each unmatched `fontName`, with usage counts. */
export function unmatchedImportFonts(board: ImportedBoard): UnmatchedImportFont[] {
  const counts = new Map<string, number>();
  for (const element of board.elements) {
    if (element.kind !== "text" && element.kind !== "sticky") continue;
    const name = element.data["fontName"];
    if (typeof name === "string" && name.length > 0) counts.set(name, (counts.get(name) ?? 0) + 1);
  }
  return [...counts.entries()]
    .map(([name, count]) => ({ name, count }))
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
}

/** What to import when the user does not pick a replacement for an unmatched font. */
export function importFontDecision(name: string, choice: FontFamilyId | null): FontFamilyId {
  if (choice !== null) return choice;
  return matchFontFamily(name) ?? DEFAULT_FONT_FAMILY;
}

/** Applies the chooser's decisions to the board: sets `fontFamily`, drops `fontName`. */
export function applyImportFontChoices(
  board: ImportedBoard,
  choices: Readonly<Record<string, FontFamilyId>>,
): ImportedBoard {
  let changed = false;
  const elements: ImportedElement[] = board.elements.map((element) => {
    if (element.kind !== "text" && element.kind !== "sticky") return element;
    const name = element.data["fontName"];
    if (typeof name !== "string" || name.length === 0) return element;
    const family = choices[name] ?? matchFontFamily(name) ?? DEFAULT_FONT_FAMILY;
    const data = { ...element.data };
    delete data["fontName"];
    if (family !== DEFAULT_FONT_FAMILY) data["fontFamily"] = family;
    changed = true;
    return { ...element, data };
  });
  return changed ? { ...board, elements } : board;
}
