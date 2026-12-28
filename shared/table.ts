// Table defaults, track sizing, cell mutations and validation. Pure, no DOM.

import type { Vec2 } from "./canvas";
import { isColor } from "./color";
import { isFontFamilyId } from "./fonts";
import { isHexColor, normalizeLists, normalizeMarks } from "./richtext";
import type { ElementPatch, FontFamilyId, TableCell, TableData, TableElement, TextVerticalAlign } from "./types";

export const TABLE_PICKER_SIZE = 10;
export const TABLE_MAX_ROWS = 30;
export const TABLE_MAX_COLS = 20;

export const DEFAULT_TABLE_ROWS = 3;
export const DEFAULT_TABLE_COLS = 3;
export const DEFAULT_TABLE_COL_W = 120;
export const DEFAULT_TABLE_ROW_H = 44;

export const MIN_TABLE_COL_W = 40;
export const MIN_TABLE_ROW_H = 28;

export const DEFAULT_TABLE_FILL = "#ffffff";
export const DEFAULT_TABLE_BORDER_COLOR = "#9ca3af";
export const DEFAULT_TABLE_BORDER_WIDTH = 1;
export const DEFAULT_TABLE_TEXT_COLOR = "#111827";
export const DEFAULT_TABLE_FONT_SIZE = 14;
export const DEFAULT_TABLE_LINE_HEIGHT = 1.35;

export const TABLE_CELL_PAD_X = 10;
export const TABLE_CELL_PAD_Y = 8;

export function emptyTableCell(): TableCell {
  return { text: "" };
}

export function clampTableRows(rows: number): number {
  if (!Number.isFinite(rows)) return DEFAULT_TABLE_ROWS;
  return Math.max(1, Math.min(TABLE_MAX_ROWS, Math.round(rows)));
}

export function clampTableCols(cols: number): number {
  if (!Number.isFinite(cols)) return DEFAULT_TABLE_COLS;
  return Math.max(1, Math.min(TABLE_MAX_COLS, Math.round(cols)));
}

export function createTableData(rows = DEFAULT_TABLE_ROWS, cols = DEFAULT_TABLE_COLS): TableData {
  const r = clampTableRows(rows);
  const c = clampTableCols(cols);
  return {
    rows: r,
    cols: c,
    cells: Array.from({ length: r }, () => Array.from({ length: c }, emptyTableCell)),
    colWidths: Array.from({ length: c }, () => DEFAULT_TABLE_COL_W),
    rowHeights: Array.from({ length: r }, () => DEFAULT_TABLE_ROW_H),
    fill: DEFAULT_TABLE_FILL,
    fillEnabled: true,
    borderColor: DEFAULT_TABLE_BORDER_COLOR,
    borderEnabled: true,
    borderWidth: DEFAULT_TABLE_BORDER_WIDTH,
    textColor: DEFAULT_TABLE_TEXT_COLOR,
    fontSize: DEFAULT_TABLE_FONT_SIZE,
    lineHeight: DEFAULT_TABLE_LINE_HEIGHT,
    align: "left",
    vAlign: "middle",
    fontFamily: "sans",
  };
}

export function defaultTableSize(rows: number, cols: number): { w: number; h: number } {
  return {
    w: clampTableCols(cols) * DEFAULT_TABLE_COL_W,
    h: clampTableRows(rows) * DEFAULT_TABLE_ROW_H,
  };
}

/** Resolves proportional track weights into pixel sizes summing to `totalPx`. */
export function resolveTableTrackSizes(weights: readonly number[], count: number, totalPx: number): number[] {
  const safeCount = Math.max(1, count);
  const safeTotal = Number.isFinite(totalPx) && totalPx > 0 ? totalPx : safeCount * 40;
  const cleaned: number[] = [];
  let sum = 0;
  for (let i = 0; i < safeCount; i += 1) {
    const raw = weights[i];
    const w = typeof raw === "number" && Number.isFinite(raw) && raw > 0 ? raw : 1;
    cleaned.push(w);
    sum += w;
  }
  if (sum <= 0) {
    const even = safeTotal / safeCount;
    return Array.from({ length: safeCount }, () => even);
  }
  return cleaned.map((w) => (w / sum) * safeTotal);
}

export interface CellBounds {
  x: number;
  y: number;
  w: number;
  h: number;
}

export function tableCellBounds(
  element: Pick<TableElement, "w" | "h" | "data">,
  row: number,
  col: number,
): CellBounds | null {
  if (row < 0 || row >= element.data.rows || col < 0 || col >= element.data.cols) return null;
  const cols = resolveTableTrackSizes(element.data.colWidths, element.data.cols, element.w);
  const rows = resolveTableTrackSizes(element.data.rowHeights, element.data.rows, element.h);
  let x = 0;
  for (let c = 0; c < col; c += 1) x += cols[c] ?? 0;
  let y = 0;
  for (let r = 0; r < row; r += 1) y += rows[r] ?? 0;
  return { x, y, w: cols[col] ?? 0, h: rows[row] ?? 0 };
}

export function tableCellAtPoint(
  element: Pick<TableElement, "x" | "y" | "w" | "h" | "data">,
  world: Vec2,
): { row: number; col: number } | null {
  const lx = world.x - element.x;
  const ly = world.y - element.y;
  if (lx < 0 || ly < 0 || lx > element.w || ly > element.h) return null;
  const cols = resolveTableTrackSizes(element.data.colWidths, element.data.cols, element.w);
  const rows = resolveTableTrackSizes(element.data.rowHeights, element.data.rows, element.h);
  let col = cols.length - 1;
  let accX = 0;
  for (let c = 0; c < cols.length; c += 1) {
    accX += cols[c] ?? 0;
    if (lx <= accX || c === cols.length - 1) {
      col = c;
      break;
    }
  }
  let row = rows.length - 1;
  let accY = 0;
  for (let r = 0; r < rows.length; r += 1) {
    accY += rows[r] ?? 0;
    if (ly <= accY || r === rows.length - 1) {
      row = r;
      break;
    }
  }
  return { row, col };
}

export interface EffectiveCellStyle {
  fill: string | null;
  textColor: string;
  fontSize: number;
  lineHeight: number;
  align: "left" | "center" | "right";
  vAlign: TextVerticalAlign;
  fontFamily: FontFamilyId;
}

export function tableCellEffectiveStyle(data: TableData, cell: TableCell | undefined): EffectiveCellStyle {
  const tableHasFill = data.fillEnabled !== false && data.fill !== "none" && data.fill !== "transparent";
  const fill = cell?.fill !== undefined ? cell.fill : tableHasFill ? data.fill : null;
  return {
    fill,
    textColor: cell?.textColor ?? data.textColor ?? DEFAULT_TABLE_TEXT_COLOR,
    fontSize: cell?.fontSize ?? data.fontSize ?? DEFAULT_TABLE_FONT_SIZE,
    lineHeight: cell?.lineHeight ?? data.lineHeight ?? DEFAULT_TABLE_LINE_HEIGHT,
    align: cell?.align ?? data.align ?? "left",
    vAlign: cell?.vAlign ?? data.vAlign ?? "middle",
    fontFamily: cell?.fontFamily ?? data.fontFamily ?? "sans",
  };
}

function roundTrack(px: number): number {
  return Math.round(px * 100) / 100;
}

/** Inserts an empty row at `insertAt` (0..rows), preserving existing row heights and growing `element.h`. */
export function addTableRow(element: TableElement, insertAt = element.data.rows): ElementPatch | null {
  if (element.data.rows >= TABLE_MAX_ROWS) return null;
  const idx = Math.max(0, Math.min(element.data.rows, insertAt));
  const rowPx = resolveTableTrackSizes(element.data.rowHeights, element.data.rows, element.h);
  const newRowH = Math.max(MIN_TABLE_ROW_H, Math.round(element.h / Math.max(1, element.data.rows)));
  const nextRowPx = [...rowPx];
  nextRowPx.splice(idx, 0, newRowH);
  const nextCells = element.data.cells.map((row) => [...row]);
  nextCells.splice(
    idx,
    0,
    Array.from({ length: element.data.cols }, emptyTableCell),
  );
  return {
    h: roundTrack(element.h + newRowH),
    data: {
      rows: element.data.rows + 1,
      cells: nextCells,
      rowHeights: nextRowPx.map(roundTrack),
    },
  };
}

/** Inserts an empty column at `insertAt` (0..cols), preserving existing column widths and growing `element.w`. */
export function addTableColumn(element: TableElement, insertAt = element.data.cols): ElementPatch | null {
  if (element.data.cols >= TABLE_MAX_COLS) return null;
  const idx = Math.max(0, Math.min(element.data.cols, insertAt));
  const colPx = resolveTableTrackSizes(element.data.colWidths, element.data.cols, element.w);
  const newColW = Math.max(MIN_TABLE_COL_W, Math.round(element.w / Math.max(1, element.data.cols)));
  const nextColPx = [...colPx];
  nextColPx.splice(idx, 0, newColW);
  const nextCells = element.data.cells.map((row) => {
    const copy = [...row];
    copy.splice(idx, 0, emptyTableCell());
    return copy;
  });
  return {
    w: roundTrack(element.w + newColW),
    data: {
      cols: element.data.cols + 1,
      cells: nextCells,
      colWidths: nextColPx.map(roundTrack),
    },
  };
}

export function deleteTableRow(element: TableElement, rowIndex: number): ElementPatch | null {
  if (element.data.rows <= 1) return null;
  if (rowIndex < 0 || rowIndex >= element.data.rows) return null;
  const rowPx = resolveTableTrackSizes(element.data.rowHeights, element.data.rows, element.h);
  rowPx.splice(rowIndex, 1);
  const nextCells = element.data.cells.filter((_, i) => i !== rowIndex);
  const nextH = Math.max(MIN_TABLE_ROW_H, rowPx.reduce((a, b) => a + b, 0));
  return {
    h: roundTrack(nextH),
    data: {
      rows: element.data.rows - 1,
      cells: nextCells,
      rowHeights: rowPx.map(roundTrack),
    },
  };
}

export function deleteTableColumn(element: TableElement, colIndex: number): ElementPatch | null {
  if (element.data.cols <= 1) return null;
  if (colIndex < 0 || colIndex >= element.data.cols) return null;
  const colPx = resolveTableTrackSizes(element.data.colWidths, element.data.cols, element.w);
  colPx.splice(colIndex, 1);
  const nextCells = element.data.cells.map((row) => row.filter((_, i) => i !== colIndex));
  const nextW = Math.max(MIN_TABLE_COL_W, colPx.reduce((a, b) => a + b, 0));
  return {
    w: roundTrack(nextW),
    data: {
      cols: element.data.cols - 1,
      cells: nextCells,
      colWidths: colPx.map(roundTrack),
    },
  };
}

/** Redistributes width between `colIndex` and `colIndex + 1`, keeping total table width fixed. */
export function resizeTableColDivider(element: TableElement, colIndex: number, dx: number): ElementPatch | null {
  if (colIndex < 0 || colIndex >= element.data.cols - 1) return null;
  const colPx = resolveTableTrackSizes(element.data.colWidths, element.data.cols, element.w);
  const left = colPx[colIndex] ?? MIN_TABLE_COL_W;
  const right = colPx[colIndex + 1] ?? MIN_TABLE_COL_W;
  const minW = Math.min(MIN_TABLE_COL_W, (left + right) / 2);
  const clampedDx = Math.max(-(left - minW), Math.min(right - minW, dx));
  colPx[colIndex] = left + clampedDx;
  colPx[colIndex + 1] = right - clampedDx;
  return { data: { colWidths: colPx.map(roundTrack) } };
}

/** Resizes `rowIndex` by `dy`, growing or shrinking total table height while preserving other rows. */
export function resizeTableRowDivider(
  element: TableElement,
  rowIndex: number,
  dy: number,
  minRowHeight = MIN_TABLE_ROW_H,
): ElementPatch | null {
  if (rowIndex < 0 || rowIndex >= element.data.rows) return null;
  const rowPx = resolveTableTrackSizes(element.data.rowHeights, element.data.rows, element.h);
  const current = rowPx[rowIndex] ?? MIN_TABLE_ROW_H;
  const floor = Math.max(MIN_TABLE_ROW_H, minRowHeight);
  const nextRowH = Math.max(floor, current + dy);
  const delta = nextRowH - current;
  rowPx[rowIndex] = nextRowH;
  return {
    h: roundTrack(Math.max(MIN_TABLE_ROW_H, element.h + delta)),
    data: { rowHeights: rowPx.map(roundTrack) },
  };
}

export function patchTableCell(
  element: TableElement,
  row: number,
  col: number,
  cellPatch: Partial<TableCell>,
): ElementPatch | null {
  if (row < 0 || row >= element.data.rows || col < 0 || col >= element.data.cols) return null;
  const nextCells = element.data.cells.map((r, rIdx) => {
    if (rIdx !== row) return r;
    return r.map((cell, cIdx) => {
      if (cIdx !== col) return cell;
      const merged: TableCell = { ...cell, ...cellPatch };
      for (const key of Object.keys(merged) as (keyof TableCell)[]) {
        if (merged[key] === undefined) delete merged[key];
      }
      return merged;
    });
  });
  return { data: { cells: nextCells } };
}

/** Updates table-level defaults and clears the specified per-cell override keys across all cells. */
export function patchTableDefaultsAndClearCells(
  element: TableElement,
  tablePatch: Partial<TableData>,
  clearCellKeys: readonly (keyof TableCell)[],
): ElementPatch {
  if (clearCellKeys.length === 0) return { data: tablePatch as Record<string, unknown> };
  const nextCells = element.data.cells.map((row) =>
    row.map((cell) => {
      let changed = false;
      const copy: TableCell = { ...cell };
      for (const key of clearCellKeys) {
        if (copy[key] !== undefined) {
          delete copy[key];
          changed = true;
        }
      }
      return changed ? copy : cell;
    }),
  );
  return {
    data: {
      ...(tablePatch as Record<string, unknown>),
      cells: nextCells,
    },
  };
}

export function tablePlainText(data: TableData): string {
  return data.cells
    .map((row) => row.map((cell) => cell.text).join("\t"))
    .filter((line) => line.trim().length > 0)
    .join("\n");
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function validateCellStyleFields(cell: Record<string, unknown>, label: string): string | null {
  if (cell["fill"] !== undefined) {
    if (typeof cell["fill"] !== "string" || !isColor(cell["fill"])) return `${label}.fill must be a hex colour`;
    cell["fill"] = cell["fill"].toLowerCase();
  }
  if (cell["textColor"] !== undefined) {
    if (typeof cell["textColor"] !== "string" || !isHexColor(cell["textColor"])) {
      return `${label}.textColor must be a hex colour`;
    }
  }
  if (cell["align"] !== undefined && cell["align"] !== "left" && cell["align"] !== "center" && cell["align"] !== "right") {
    return `${label}.align must be left, center or right`;
  }
  if (cell["vAlign"] !== undefined && cell["vAlign"] !== "top" && cell["vAlign"] !== "middle" && cell["vAlign"] !== "bottom") {
    return `${label}.vAlign must be top, middle or bottom`;
  }
  const fontSize = cell["fontSize"];
  if (fontSize !== undefined && (typeof fontSize !== "number" || !Number.isFinite(fontSize) || fontSize <= 0 || fontSize > 400)) {
    return `${label}.fontSize must be between 1 and 400`;
  }
  const lineHeight = cell["lineHeight"];
  if (lineHeight !== undefined && (typeof lineHeight !== "number" || !Number.isFinite(lineHeight) || lineHeight < 1 || lineHeight > 4)) {
    return `${label}.lineHeight must be between 1 and 4`;
  }
  if (cell["fontFamily"] !== undefined && !isFontFamilyId(cell["fontFamily"])) {
    return `${label}.fontFamily must be a known font family`;
  }
  return null;
}

/** Validates and normalizes `TableData` on create and update merge. Returns error message or null. */
export function validateTableData(data: Record<string, unknown>): string | null {
  const rows = data["rows"];
  const cols = data["cols"];
  if (typeof rows !== "number" || !Number.isInteger(rows) || rows < 1 || rows > TABLE_MAX_ROWS) {
    return `rows must be an integer between 1 and ${TABLE_MAX_ROWS}`;
  }
  if (typeof cols !== "number" || !Number.isInteger(cols) || cols < 1 || cols > TABLE_MAX_COLS) {
    return `cols must be an integer between 1 and ${TABLE_MAX_COLS}`;
  }

  const cells = data["cells"];
  if (!Array.isArray(cells) || cells.length !== rows) {
    return "cells must have length equal to rows";
  }
  for (let r = 0; r < rows; r += 1) {
    const row = cells[r];
    if (!Array.isArray(row) || row.length !== cols) {
      return `cells[${r}] must have length equal to cols`;
    }
    for (let c = 0; c < cols; c += 1) {
      const cell = row[c];
      if (!isPlainObject(cell)) return `cells[${r}][${c}] must be an object`;
      const text = cell["text"];
      if (typeof text !== "string") return `cells[${r}][${c}].text must be a string`;
      if (cell["marks"] !== undefined) {
        if (!Array.isArray(cell["marks"])) return `cells[${r}][${c}].marks must be an array`;
        const rawMarks = cell["marks"] as unknown[];
        if (rawMarks.length > 200) return `cells[${r}][${c}] has too many marks`;
        for (const entry of rawMarks) {
          if (!isPlainObject(entry)) return "mark must be an object";
          const color = entry["color"];
          if (color !== undefined && (typeof color !== "string" || !isHexColor(color))) {
            return "mark colour must be a hex colour";
          }
        }
        cell["marks"] = normalizeMarks(text, rawMarks);
      }
      if (cell["lists"] !== undefined) {
        if (!Array.isArray(cell["lists"])) return `cells[${r}][${c}].lists must be an array`;
        const rawLists = cell["lists"] as unknown[];
        if (rawLists.length > 200) return `cells[${r}][${c}] has too many list items`;
        for (const entry of rawLists) {
          if (!isPlainObject(entry)) return "list entry must be an object";
          const line = entry["line"];
          const type = entry["type"];
          if (typeof line !== "number" || !Number.isInteger(line) || line < 0) {
            return "list line must be a non-negative integer";
          }
          if (type !== "bullet" && type !== "ordered") {
            return "list type must be bullet or ordered";
          }
        }
        cell["lists"] = normalizeLists(text, rawLists);
      }
      const cellStyleErr = validateCellStyleFields(cell, `cells[${r}][${c}]`);
      if (cellStyleErr !== null) return cellStyleErr;
    }
  }

  const colWidths = data["colWidths"];
  if (!Array.isArray(colWidths) || colWidths.length !== cols) {
    return "colWidths must have length equal to cols";
  }
  for (let c = 0; c < cols; c += 1) {
    const val = colWidths[c];
    if (typeof val !== "number" || !Number.isFinite(val) || val <= 0) {
      return `colWidths[${c}] must be a positive number`;
    }
  }

  const rowHeights = data["rowHeights"];
  if (!Array.isArray(rowHeights) || rowHeights.length !== rows) {
    return "rowHeights must have length equal to rows";
  }
  for (let r = 0; r < rows; r += 1) {
    const val = rowHeights[r];
    if (typeof val !== "number" || !Number.isFinite(val) || val <= 0) {
      return `rowHeights[${r}] must be a positive number`;
    }
  }

  if (typeof data["fill"] !== "string" || !isColor(data["fill"])) {
    return "fill must be a hex colour";
  }
  data["fill"] = data["fill"].toLowerCase();
  if (data["fillEnabled"] !== undefined && typeof data["fillEnabled"] !== "boolean") {
    return "fillEnabled must be a boolean";
  }
  if (typeof data["borderColor"] !== "string" || !isColor(data["borderColor"])) {
    return "borderColor must be a hex colour";
  }
  data["borderColor"] = data["borderColor"].toLowerCase();
  if (data["borderEnabled"] !== undefined && typeof data["borderEnabled"] !== "boolean") {
    return "borderEnabled must be a boolean";
  }
  const borderWidth = data["borderWidth"];
  if (typeof borderWidth !== "number" || !Number.isFinite(borderWidth) || borderWidth < 0 || borderWidth > 8) {
    return "borderWidth must be between 0 and 8";
  }

  return validateCellStyleFields(data, "table");
}
