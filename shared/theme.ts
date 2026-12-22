// Colour themes are a per-user preference: the same board renders in light or dark chrome.

export type Theme = "light" | "dark";

export const THEMES: readonly Theme[] = ["light", "dark"];

export function isTheme(value: unknown): value is Theme {
  return value === "light" || value === "dark";
}
