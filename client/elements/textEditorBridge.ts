import type { TextListType, TextStyle } from "@shared/richtext";
import type { Id } from "@shared/types";
import { create } from "zustand";

export interface TextEditorController {
  elementId: Id;
  activeStyles: Partial<Record<TextStyle, boolean>>;
  activeLists: { bullet?: boolean; ordered?: boolean };
  /** Single normalized hex colour of the current selection/caret, or null when mixed. */
  activeColor: string | null;
  onStyle: (style: TextStyle) => void;
  onColor: (color: string) => void;
  onList: (type: TextListType) => void;
  focusEditor: () => void;
}

interface TextEditorBridgeStore {
  controller: TextEditorController | null;
  setController: (controller: TextEditorController | null) => void;
}

export const useTextEditorBridge = create<TextEditorBridgeStore>((set) => ({
  controller: null,
  setController: (controller) => set({ controller }),
}));
