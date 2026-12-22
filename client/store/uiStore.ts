import type { ImportFormat } from "@shared/import";
import type { StrokeDash } from "@shared/stroke";
import type { Id, Tool, UploadKind } from "@shared/types";
import { create } from "zustand";

export type MediaDialogMode = "upload" | "record";
export type ShapeKind = "rect" | "ellipse" | "triangle" | "diamond";
/** Which arrowhead the arrow tool draws: a normal arrow, a double arrow, or a plain line. */
export type ArrowKind = "end" | "both" | "none";
/** Which screen edge the tool sidebar is docked to. */
export type SidebarPosition = "left" | "right" | "top" | "bottom";

const SIDEBAR_POSITION_KEY = "brdysch.sidebarPosition";
const SIDEBAR_POSITIONS: readonly SidebarPosition[] = ["left", "right", "top", "bottom"];

function loadSidebarPosition(): SidebarPosition {
  if (typeof window === "undefined") return "left";
  try {
    const raw = window.localStorage.getItem(SIDEBAR_POSITION_KEY);
    return (SIDEBAR_POSITIONS as readonly string[]).includes(raw ?? "") ? (raw as SidebarPosition) : "left";
  } catch {
    return "left";
  }
}

function persistSidebarPosition(position: SidebarPosition): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(SIDEBAR_POSITION_KEY, position);
  } catch {
    // Storage can be unavailable (private mode); the position falls back to the default on reload.
  }
}

export interface MediaDialogState {
  kind: UploadKind;
  mode: MediaDialogMode;
  /** Set by the inspector's "Replace": the dialog patches this element instead of creating one. */
  replaceId?: Id;
}

export interface Toast {
  id: string;
  message: string;
  tone: "info" | "error";
  /** Optional link shown in the toast (e.g. open the newly created board copy). */
  action?: { label: string; to: string };
}

export interface UiStore {
  tool: Tool;
  setTool(t: Tool): void;
  shapeKind: ShapeKind;
  setShapeKind(k: ShapeKind): void;
  arrowKind: ArrowKind;
  setArrowKind(k: ArrowKind): void;
  sidebarPosition: SidebarPosition;
  setSidebarPosition(position: SidebarPosition): void;
  /** Stroke colour used for the next arrow/freehand drawn. */
  drawColor: string;
  setDrawColor(color: string): void;
  /** Stroke style and width used for the next arrow/freehand drawn. */
  drawStrokeDash: StrokeDash;
  setDrawStrokeDash(dash: StrokeDash): void;
  drawStrokeWidth: number;
  setDrawStrokeWidth(width: number): void;
  mediaDialog: MediaDialogState | null;
  /** The optional `replaceId` makes the dialog patch that element instead of creating a new one. */
  openMediaDialog(kind: UploadKind, mode: MediaDialogMode, replaceId?: Id): void;
  closeMediaDialog(): void;
  widgetPickerOpen: boolean;
  setWidgetPickerOpen(open: boolean): void;
  shareDialogOpen: boolean;
  setShareDialogOpen(open: boolean): void;
  participantsOpen: boolean;
  setParticipantsOpen(open: boolean): void;
  /** Active board-import format, or null when the import dialog is closed. */
  importFormat: ImportFormat | null;
  openImportDialog(format: ImportFormat): void;
  closeImportDialog(): void;
  toasts: Toast[];
  pushToast(message: string, tone?: "info" | "error", action?: Toast["action"]): void;
  dismissToast(id: string): void;
}

const TOAST_TTL_MS = 4000;

export const useUiStore = create<UiStore>((set) => ({
  tool: "select",
  setTool: (tool) => set({ tool }),
  shapeKind: "rect",
  setShapeKind: (shapeKind) => set({ shapeKind }),
  arrowKind: "end",
  setArrowKind: (arrowKind) => set({ arrowKind }),
  sidebarPosition: loadSidebarPosition(),
  setSidebarPosition: (sidebarPosition) => {
    persistSidebarPosition(sidebarPosition);
    set({ sidebarPosition });
  },
  drawColor: "#111827",
  setDrawColor: (drawColor) => set({ drawColor }),
  drawStrokeDash: "solid",
  setDrawStrokeDash: (drawStrokeDash) => set({ drawStrokeDash }),
  drawStrokeWidth: 2,
  setDrawStrokeWidth: (drawStrokeWidth) => set({ drawStrokeWidth }),
  mediaDialog: null,
  openMediaDialog: (kind, mode, replaceId) =>
    set({
      mediaDialog: {
        kind,
        mode: kind === "image" ? "upload" : mode,
        ...(replaceId === undefined ? {} : { replaceId }),
      },
    }),
  closeMediaDialog: () => set({ mediaDialog: null }),
  widgetPickerOpen: false,
  setWidgetPickerOpen: (widgetPickerOpen) => set({ widgetPickerOpen }),
  shareDialogOpen: false,
  setShareDialogOpen: (shareDialogOpen) => set({ shareDialogOpen }),
  participantsOpen: false,
  setParticipantsOpen: (participantsOpen) => set({ participantsOpen }),
  importFormat: null,
  openImportDialog: (importFormat) => set({ importFormat }),
  closeImportDialog: () => set({ importFormat: null }),
  toasts: [],
  pushToast: (message, tone = "info", action) => {
    const id = crypto.randomUUID();
    set((state) => ({
      toasts: [...state.toasts, { id, message, tone, ...(action === undefined ? {} : { action }) }],
    }));
    window.setTimeout(() => useUiStore.getState().dismissToast(id), TOAST_TTL_MS);
  },
  dismissToast: (id) => set((state) => ({ toasts: state.toasts.filter((toast) => toast.id !== id) })),
}));
