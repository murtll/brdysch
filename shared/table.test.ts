import { describe, expect, it } from "vitest";
import { createElement } from "./elements";
import {
  addTableColumn,
  addTableRow,
  createTableData,
  DEFAULT_TABLE_COL_W,
  DEFAULT_TABLE_ROW_H,
  deleteTableColumn,
  deleteTableRow,
  MIN_TABLE_COL_W,
  MIN_TABLE_ROW_H,
  patchTableCell,
  patchTableDefaultsAndClearCells,
  resizeTableColDivider,
  resizeTableRowDivider,
  resolveTableTrackSizes,
  TABLE_MAX_COLS,
  TABLE_MAX_ROWS,
  tableCellAtPoint,
  tableCellBounds,
  tablePlainText,
  validateTableData,
} from "./table";
import type { TableCell, TableElement } from "./types";

function makeTable(rows = 3, cols = 4, overrides: Partial<{ w: number; h: number }> = {}): TableElement {
  return createElement("table", {
    id: "tbl-1",
    boardId: "b-1",
    createdBy: "u-1",
    x: 100,
    y: 200,
    ...overrides,
    data: createTableData(rows, cols) as unknown as Record<string, unknown>,
  }) as TableElement;
}

describe("table geometry and mutations", () => {
  it("sizes new tables from rows × cols defaults and clamps on createElement", () => {
    const t = makeTable(5, 5);
    expect(t.w).toBe(5 * DEFAULT_TABLE_COL_W);
    expect(t.h).toBe(5 * DEFAULT_TABLE_ROW_H);
    expect(t.data.cells).toHaveLength(5);
    expect(t.data.cells[0]).toHaveLength(5);

    const tiny = makeTable(1, 1, { w: 5, h: 5 });
    expect(tiny.w).toBeGreaterThanOrEqual(40);
    expect(tiny.h).toBeGreaterThanOrEqual(28);
  });

  it("resolves proportional track sizes summing to totalPx", () => {
    const sizes = resolveTableTrackSizes([1, 2, 1], 3, 400);
    expect(sizes).toEqual([100, 200, 100]);
    const fallback = resolveTableTrackSizes([], 4, 200);
    expect(fallback).toEqual([50, 50, 50, 50]);
  });

  it("maps cell bounds and world points to cell coordinates", () => {
    const t = makeTable(2, 3);
    const bounds = tableCellBounds(t, 1, 2);
    expect(bounds).toEqual({
      x: 2 * DEFAULT_TABLE_COL_W,
      y: DEFAULT_TABLE_ROW_H,
      w: DEFAULT_TABLE_COL_W,
      h: DEFAULT_TABLE_ROW_H,
    });
    expect(tableCellBounds(t, 2, 0)).toBeNull();

    expect(tableCellAtPoint(t, { x: 100 + 10, y: 200 + 10 })).toEqual({ row: 0, col: 0 });
    expect(tableCellAtPoint(t, { x: 100 + 250, y: 200 + 50 })).toEqual({ row: 1, col: 2 });
    expect(tableCellAtPoint(t, { x: 50, y: 210 })).toBeNull();
  });

  it("adds and deletes rows and columns while preserving other track sizes", () => {
    const t = makeTable(2, 2);
    const addR = addTableRow(t, 1);
    expect(addR).not.toBeNull();
    expect(addR?.h).toBe(3 * DEFAULT_TABLE_ROW_H);
    expect((addR?.data as { rows: number }).rows).toBe(3);
    expect((addR?.data as { cells: unknown[][] }).cells).toHaveLength(3);

    const addC = addTableColumn(t, 0);
    expect(addC).not.toBeNull();
    expect(addC?.w).toBe(3 * DEFAULT_TABLE_COL_W);
    expect((addC?.data as { cols: number }).cols).toBe(3);

    expect(deleteTableRow(makeTable(1, 2), 0)).toBeNull();
    expect(deleteTableColumn(makeTable(2, 1), 0)).toBeNull();

    const delR = deleteTableRow(t, 0);
    expect(delR?.h).toBe(DEFAULT_TABLE_ROW_H);
    expect((delR?.data as { rows: number }).rows).toBe(1);

    const delC = deleteTableColumn(t, 1);
    expect(delC?.w).toBe(DEFAULT_TABLE_COL_W);
    expect((delC?.data as { cols: number }).cols).toBe(1);
  });

  it("enforces max rows and cols on add", () => {
    expect(addTableRow(makeTable(TABLE_MAX_ROWS, 2))).toBeNull();
    expect(addTableColumn(makeTable(2, TABLE_MAX_COLS))).toBeNull();
  });

  it("redistributes adjacent columns and clamps to MIN_TABLE_COL_W on divider resize", () => {
    const t = makeTable(2, 2); // 240w: [120, 120]
    const p1 = resizeTableColDivider(t, 0, 30);
    expect((p1?.data as { colWidths: number[] }).colWidths).toEqual([150, 90]);

    const pClamped = resizeTableColDivider(t, 0, 500);
    expect((pClamped?.data as { colWidths: number[] }).colWidths).toEqual([
      240 - MIN_TABLE_COL_W,
      MIN_TABLE_COL_W,
    ]);
  });

  it("resizes a single row divider and updates table height", () => {
    const t = makeTable(2, 2); // 88h: [44, 44]
    const p = resizeTableRowDivider(t, 0, 20);
    expect(p?.h).toBe(108);
    expect((p?.data as { rowHeights: number[] }).rowHeights).toEqual([64, 44]);

    const pMin = resizeTableRowDivider(t, 0, -100, 36);
    expect(pMin?.h).toBe(36 + 44);
    expect((pMin?.data as { rowHeights: number[] }).rowHeights).toEqual([36, 44]);
    expect(MIN_TABLE_ROW_H).toBeLessThan(36);
  });

  it("patches single cell and clears per-cell overrides on table-wide update", () => {
    const t = makeTable(2, 2);
    const pCell = patchTableCell(t, 0, 1, { text: "Hello", fill: "#fde68a" });
    expect((pCell?.data as { cells: { text: string; fill?: string }[][] }).cells[0]?.[1]).toEqual({
      text: "Hello",
      fill: "#fde68a",
    });

    const withCellFill: TableElement = {
      ...t,
      data: { ...t.data, cells: (pCell?.data as { cells: TableCell[][] }).cells },
    };
    expect(tablePlainText(withCellFill.data)).toBe("\tHello");

    const cleared = patchTableDefaultsAndClearCells(withCellFill, { fill: "#bfdbfe" }, ["fill"]);
    expect((cleared.data as { fill: string }).fill).toBe("#bfdbfe");
    expect((cleared.data as { cells: { fill?: string }[][] }).cells[0]?.[1]?.fill).toBeUndefined();
  });

  it("validates table data thoroughly and normalizes colours and marks", () => {
    const valid = createTableData(2, 2) as unknown as Record<string, unknown>;
    valid["fill"] = "#ABCDEF";
    valid["borderColor"] = "#112233";
    expect(validateTableData(valid)).toBeNull();
    expect(valid["fill"]).toBe("#abcdef");
    expect(valid["borderColor"]).toBe("#112233");

    expect(validateTableData({ ...createTableData(2, 2), rows: 0 })).toMatch(/rows/);
    expect(validateTableData({ ...createTableData(2, 2), cols: TABLE_MAX_COLS + 1 })).toMatch(/cols/);
    expect(validateTableData({ ...createTableData(2, 2), colWidths: [100] })).toMatch(/colWidths/);
    expect(validateTableData({ ...createTableData(2, 2), rowHeights: [0, 44] })).toMatch(/rowHeights/);
    expect(validateTableData({ ...createTableData(2, 2), borderWidth: 9 })).toMatch(/borderWidth/);
    expect(validateTableData({ ...createTableData(2, 2), fill: "red" })).toMatch(/fill/);

    const badCells = createTableData(2, 2);
    badCells.cells[0]!.pop();
    expect(validateTableData(badCells as unknown as Record<string, unknown>)).toMatch(/cells\[0\]/);

    const badMark = createTableData(1, 1);
    badMark.cells[0]![0] = { text: "hi", marks: [{ start: 0, end: 2, color: "not-hex" }] };
    expect(validateTableData(badMark as unknown as Record<string, unknown>)).toMatch(/hex/);
  });
});
