// Colour theme preference: applied to <html> (class + color-scheme) and persisted locally so the
// sign-in screen already uses the user's last choice before the profile arrives.

import type { Theme } from "@shared/types";
import { create } from "zustand";

const STORAGE_KEY = "brdysch.theme";

function systemTheme(): Theme {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") return "light";
  return window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
}

function storedTheme(): Theme | null {
  try {
    const value = window.localStorage.getItem(STORAGE_KEY);
    return value === "light" || value === "dark" ? value : null;
  } catch {
    return null;
  }
}

function applyTheme(theme: Theme): void {
  if (typeof document === "undefined") return;
  document.documentElement.classList.toggle("dark", theme === "dark");
  document.documentElement.dataset["theme"] = theme;
}

export interface ThemeStore {
  theme: Theme;
  /** Sets and applies the theme; `persist` keeps it in localStorage (default true). */
  setTheme(theme: Theme, persist?: boolean): void;
}

export const useThemeStore = create<ThemeStore>((set) => ({
  theme: "light",
  setTheme: (theme, persist = true) => {
    applyTheme(theme);
    if (persist) {
      try {
        window.localStorage.setItem(STORAGE_KEY, theme);
      } catch {
        // storage can be unavailable (private mode); the in-memory theme still applies.
      }
    }
    set({ theme });
  },
}));

/** Applies the persisted (or OS) theme before React renders to avoid a light flash on load. */
export function initTheme(): Theme {
  const theme = storedTheme() ?? systemTheme();
  applyTheme(theme);
  useThemeStore.setState({ theme });
  return theme;
}
