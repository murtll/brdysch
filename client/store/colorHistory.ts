// Last colours picked anywhere in the board UI (text, fills, strokes, per-run text colour).
// Persisted in localStorage so the swatch row survives reloads; never sent to the server.

import { isColor, normalizeColor } from "@shared/color";
import { create } from "zustand";

export const MAX_RECENT_COLORS = 6;
const STORAGE_KEY = "brdysch.recentColors";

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
      .filter((value) => value.length > 0)
      .slice(0, MAX_RECENT_COLORS);
  } catch {
    return [];
  }
}

function persist(colors: string[]): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(colors));
  } catch {
    // Storage can be unavailable (private mode); recent colours are a convenience only.
  }
}

export interface ColorHistoryStore {
  recent: string[];
  remember(color: string): void;
}

export const useColorHistory = create<ColorHistoryStore>((set, get) => ({
  recent: load(),
  remember: (color) => {
    const normalized = normalizeColor(color.trim());
    if (normalized === "") return;
    // One entry per RGB: a new opacity replaces the old one instead of adding a second swatch.
    const rgb = normalized.slice(0, 7);
    const next = [normalized, ...get().recent.filter((entry) => entry.slice(0, 7) !== rgb)].slice(0, MAX_RECENT_COLORS);
    persist(next);
    set({ recent: next });
  },
}));
