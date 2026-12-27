import type { Rect } from "@shared/canvas";
import type { Id, ImageCropShape } from "@shared/types";
import { create } from "zustand";

export interface ImageCropController {
  elementId: Id;
  cropRect: Rect;
  activeShape: ImageCropShape;
  cropped: boolean;
  dragging?: boolean;
  onSelectShape: (shape: ImageCropShape) => void;
  onReset: () => void;
  onDone: () => void;
}

interface ImageCropBridgeStore {
  controller: ImageCropController | null;
  setController: (controller: ImageCropController | null) => void;
}

export const useImageCropBridge = create<ImageCropBridgeStore>((set) => ({
  controller: null,
  setController: (controller) => set({ controller }),
}));
