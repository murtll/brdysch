// Board background colour palette: six default canvas tints, plus custom colours the user has
// picked. A custom colour takes the first slot and pushes the last default out, so the palette
// never grows past the fixed row. Persisted in localStorage; never sent to the server.

import { isColor, normalizeColor } from "@shared/color";
import { create } from "zustand";

export const DEFAULT_BACKGROUND_COLORS = ["#eef2f6", "#ffffff", "#f8f5ec", "#eaf2ff", "#eef7ee", "#f7eef5"] as const;
export const MAX_BACKGROUND_COLORS = DEFAULT_BACKGROUND_COLORS.length;
const STORAGE_KEY = "brdysch.backgroundColors";

function load(): string[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((value): value is string => typeof value === "string" && isColor(value))
      .map(normalizeColor)
      .filter((value) => value.length === 7)
      .slice(0, MAX_BACKGROUND_COLORS);
  } catch {
    return [];
  }
}

function persist(colors: string[]): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(colors));
  } catch {
    // Storage can be unavailable (private mode); the palette falls back to the defaults.
  }
}

/** The six visible palette colours: custom picks first, then defaults until the row is full. */
export function paletteFor(recent: readonly string[], active?: string): string[] {
  const seen = new Set<string>();
  const colors: string[] = [];
  const push = (color: string) => {
    const normalized = normalizeColor(color);
    if (normalized.length !== 7 || seen.has(normalized)) return;
    seen.add(normalized);
    colors.push(normalized);
  };
  for (const color of recent) push(color);
  for (const color of DEFAULT_BACKGROUND_COLORS) push(color);
  const palette = colors.slice(0, MAX_BACKGROUND_COLORS);
  // The board's current custom colour stays selectable even if it came from another device.
  const normalizedActive = active === undefined ? "" : normalizeColor(active);
  if (normalizedActive.length === 7 && !seen.has(normalizedActive)) {
    palette[palette.length - 1] = normalizedActive;
  }
  return palette;
}

export interface BackgroundPaletteStore {
  recent: string[];
  /** Records a custom colour; defaults and duplicates are ignored. */
  remember(color: string): void;
}

export const useBackgroundPalette = create<BackgroundPaletteStore>((set, get) => ({
  recent: load(),
  remember: (color) => {
    const normalized = normalizeColor(color.trim());
    if (normalized.length !== 7) return;
    if ((DEFAULT_BACKGROUND_COLORS as readonly string[]).includes(normalized)) return;
    const next = [normalized, ...get().recent.filter((entry) => entry !== normalized)].slice(0, MAX_BACKGROUND_COLORS);
    persist(next);
    set({ recent: next });
  },
}));
