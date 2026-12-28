import type { Id } from "@shared/types";
import { create } from "zustand";

export interface TableCellCoords {
  elementId: Id;
  row: number;
  col: number;
}

interface TableBridgeStore {
  activeCell: TableCellCoords | null;
  editingCell: TableCellCoords | null;
  setActiveCell: (cell: TableCellCoords | null) => void;
  setEditingCell: (cell: TableCellCoords | null) => void;
}

export const useTableBridge = create<TableBridgeStore>((set) => ({
  activeCell: null,
  editingCell: null,
  setActiveCell: (activeCell) => set({ activeCell }),
  setEditingCell: (editingCell) => set({ editingCell }),
}));
