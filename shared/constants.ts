import type { StickyColor } from "./types";

export const MIN_ZOOM = 0.1;
export const MAX_ZOOM = 4;
export const ZOOM_STEP = 1.2;
export const GRID_SIZE = 8;
export const Z_BASE = 1;
export const CURSOR_THROTTLE_MS = 50;
export const DRAG_PATCH_MS = 50;
export const MAX_UPLOAD_BYTES = 200 * 1024 * 1024;
export const UPLOAD_CHUNK_BYTES = 5 * 1024 * 1024;
export const MAX_ELEMENTS_PER_BOARD = 2000;
export const WHEEL_DURATION_MS = 3200;

export const STICKY_COLORS: Record<StickyColor, string> = {
  yellow: "#fde68a",
  green: "#bbf7d0",
  blue: "#bfdbfe",
  pink: "#fbcfe8",
  orange: "#fed7aa",
  purple: "#ddd6fe",
};

export const SHAPE_FILLS = ["#ffffff", "#fde68a", "#bbf7d0", "#bfdbfe", "#fbcfe8", "#e5e7eb"];
export const STROKE_COLORS = ["#111827", "#dc2626", "#2563eb", "#16a34a", "#f59e0b", "#7c3aed"];
export const TEXT_COLORS = ["#111827", "#374151", "#dc2626", "#ea580c", "#f59e0b", "#16a34a", "#0891b2", "#2563eb", "#7c3aed", "#db2777"];

export const FLASHCARD_FRONT_COLOR = "#f5f5f5";
export const FLASHCARD_BACK_COLOR = "#bfdbfe";
export const FLASHCARD_COLORS = ["#f5f5f5", "#fde68a", "#bbf7d0", "#bfdbfe", "#fbcfe8", "#ddd6fe"];

export const PRESENCE_COLORS = [
  "#e11d48",
  "#9333ea",
  "#2563eb",
  "#0891b2",
  "#16a34a",
  "#ca8a04",
  "#ea580c",
  "#db2777",
];

export function presenceColor(userId: string): string {
  let sum = 0;
  for (let i = 0; i < userId.length; i++) sum += userId.charCodeAt(i);
  return PRESENCE_COLORS[sum % PRESENCE_COLORS.length]!;
}
