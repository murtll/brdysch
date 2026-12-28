import { useCallback, useEffect, useRef, useState, type CSSProperties } from "react";
import { clsx } from "clsx";
import { cssColor } from "@shared/color";
import { isElementLocked, isElementLockedForAll, isElementPinned } from "@shared/elements";
import { fontFamilyStack } from "@shared/fonts";
import { can } from "@shared/permissions";
import {
  clipboardRichText,
  readRichText,
  richTextToInsertHtml,
  type RichTextValue,
  type TextListType,
  type TextStyle,
} from "@shared/richtext";
import {
  addTableRow,
  MIN_TABLE_ROW_H,
  patchTableCell,
  resolveTableTrackSizes,
  TABLE_CELL_PAD_X,
  TABLE_CELL_PAD_Y,
  TABLE_MAX_ROWS,
  tableCellBounds,
  tableCellEffectiveStyle,
} from "@shared/table";
import { fitTextBox } from "@shared/textMeasure";
import type { ElementPatch, TableCell, TableElement } from "@shared/types";
import { canvasTextMeasure } from "@/lib/textSize";
import { useBoardStore } from "@/store/boardStore";
import { useViewportStore } from "@/store/viewportStore";
import {
  hasExplicitDomSelection,
  insertCleanRichHtml,
  readDomRichText,
  runsToChildren,
  selectionColor,
} from "./richTextDom";
import { useTableBridge } from "./tableBridge";
import { useTextEditorBridge } from "./textEditorBridge";

function sameCellRichText(cell: TableCell | undefined, next: RichTextValue): boolean {
  if (!cell) return next.text.length === 0 && (next.marks?.length ?? 0) === 0 && (next.lists?.length ?? 0) === 0;
  return (
    (cell.text ?? "") === next.text &&
    JSON.stringify(cell.marks ?? []) === JSON.stringify(next.marks) &&
    JSON.stringify(cell.lists ?? []) === JSON.stringify(next.lists ?? [])
  );
}

function buildCellPatch(
  current: TableElement,
  row: number,
  col: number,
  value: RichTextValue,
): ElementPatch | null {
  const basePatch = patchTableCell(current, row, col, {
    text: value.text,
    marks: value.marks,
    lists: value.lists ?? [],
  });
  if (!basePatch || !basePatch.data) return null;

  if (!isElementPinned(current)) {
    const measure = canvasTextMeasure();
    const cell = current.data.cells[row]?.[col];
    const style = tableCellEffectiveStyle(current.data, cell);
    const colPx = resolveTableTrackSizes(current.data.colWidths, current.data.cols, current.w);
    const rowPx = resolveTableTrackSizes(current.data.rowHeights, current.data.rows, current.h);
    const cellW = colPx[col] ?? 60;
    const cellH = rowPx[row] ?? MIN_TABLE_ROW_H;
    if (measure) {
      const fit = fitTextBox(
        {
          text: value.text,
          marks: value.marks,
          lists: value.lists,
          fontSize: style.fontSize,
          lineHeight: style.lineHeight,
          fontFamily: style.fontFamily,
          nowrap: false,
          w: Math.max(16, cellW - TABLE_CELL_PAD_X * 2),
          h: 0,
        },
        measure,
        { w: 16, h: style.fontSize * style.lineHeight },
      );
      const neededRowH = Math.max(MIN_TABLE_ROW_H, fit.h + TABLE_CELL_PAD_Y * 2);
      if (neededRowH > cellH + 0.5) {
        const delta = neededRowH - cellH;
        const nextRowPx = rowPx.map((rh, idx) =>
          Math.round((idx === row ? neededRowH : rh) * 100) / 100,
        );
        return {
          h: Math.round((current.h + delta) * 100) / 100,
          data: {
            ...basePatch.data,
            rowHeights: nextRowPx,
          },
        };
      }
    }
  }
  return basePatch;
}

export function TableCellEditor({
  element,
  row,
  col,
}: {
  element: TableElement;
  row: number;
  col: number;
}) {
  const cell = element.data.cells[row]?.[col];
  const initial = readRichText({
    text: cell?.text ?? "",
    marks: cell?.marks,
    lists: cell?.lists,
  });
  const initialChildren = useRef(runsToChildren(initial)).current;
  const rootRef = useRef<HTMLDivElement | null>(null);
  const valueRef = useRef<RichTextValue>(initial);
  const closingRef = useRef(false);
  const switchingRef = useRef(false);
  const initialStyle = tableCellEffectiveStyle(element.data, cell);
  const [activeStyles, setActiveStyles] = useState<Partial<Record<TextStyle, boolean>>>({});
  const [activeLists, setActiveLists] = useState<{ bullet?: boolean; ordered?: boolean }>({});
  const [activeColor, setActiveColor] = useState<string | null>(cssColor(initialStyle.textColor, "#111827"));
  const k = useViewportStore((s) => s.k);

  const refreshActiveStyles = useCallback(() => {
    const root = rootRef.current;
    if (!root) return;
    const selection = window.getSelection();
    if (!selection || selection.rangeCount === 0 || !root.contains(selection.anchorNode)) return;
    setActiveColor(selectionColor(root));
    if (typeof document.queryCommandState !== "function") return;
    const anchorEl =
      selection.anchorNode instanceof HTMLElement
        ? selection.anchorNode
        : selection.anchorNode?.parentElement ?? null;
    const nearestList = anchorEl?.closest("ul, ol");
    const inRootList = nearestList !== null && nearestList !== undefined && root.contains(nearestList);
    setActiveStyles({
      bold: document.queryCommandState("bold"),
      italic: document.queryCommandState("italic"),
      underline: document.queryCommandState("underline"),
      strike: document.queryCommandState("strikeThrough"),
    });
    setActiveLists({
      bullet: (inRootList && nearestList.tagName === "UL") || document.queryCommandState("insertUnorderedList"),
      ordered: (inRootList && nearestList.tagName === "OL") || document.queryCommandState("insertOrderedList"),
    });
  }, []);

  const canEdit = () => {
    const store = useBoardStore.getState();
    const current = store.elements[element.id];
    if (!current || isElementLockedForAll(current) || (isElementLocked(current) && !can(store.role, "element:lock"))) {
      return false;
    }
    return store.connection === "online" && store.role !== null;
  };

  const syncLive = (finalCommit = false) => {
    if (!canEdit()) return;
    const store = useBoardStore.getState();
    const current = store.elements[element.id];
    if (!current || current.kind !== "table") return;
    const currentCell = current.data.cells[row]?.[col];
    const value = valueRef.current;
    if (sameCellRichText(currentCell, value)) return;
    const patch = buildCellPatch(current, row, col, value);
    if (!patch) return;
    store.patchElement(element.id, patch, finalCommit ? undefined : { live: true });
  };

  const readRoot = (): RichTextValue => {
    const root = rootRef.current;
    return root ? readDomRichText(root) : valueRef.current;
  };

  const commitChange = () => {
    valueRef.current = readRoot();
    syncLive(false);
  };

  const close = () => {
    if (closingRef.current) return;
    closingRef.current = true;
    syncLive(true);
    useTableBridge.getState().setEditingCell(null);
    useBoardStore.getState().setEditing(null);
  };

  const navigateCell = (dir: 1 | -1) => {
    if (switchingRef.current) return;
    switchingRef.current = true;
    valueRef.current = readRoot();
    syncLive(true);

    const store = useBoardStore.getState();
    const current = store.elements[element.id];
    if (!current || current.kind !== "table") {
      close();
      return;
    }
    const { rows, cols } = current.data;
    let nextRow = row;
    let nextCol = col + dir;
    if (nextCol >= cols) {
      nextCol = 0;
      nextRow += 1;
    } else if (nextCol < 0) {
      nextCol = cols - 1;
      nextRow -= 1;
    }

    if (nextRow >= rows) {
      if (rows < TABLE_MAX_ROWS && canEdit() && !isElementPinned(current)) {
        const addPatch = addTableRow(current);
        if (addPatch) {
          store.patchElement(current.id, addPatch);
          nextRow = rows;
          nextCol = 0;
        } else {
          switchingRef.current = false;
          return;
        }
      } else {
        switchingRef.current = false;
        return;
      }
    } else if (nextRow < 0) {
      switchingRef.current = false;
      return;
    }

    const nextCoords = { elementId: element.id, row: nextRow, col: nextCol };
    useTableBridge.getState().setActiveCell(nextCoords);
    useTableBridge.getState().setEditingCell(nextCoords);
  };

  useEffect(() => {
    const node = rootRef.current;
    if (!node) return;
    node.focus({ preventScroll: true });
    const range = document.createRange();
    if ((node.textContent ?? "").length === 0 && node.querySelector("li") === null) {
      range.setStart(node, 0);
      range.collapse(true);
    } else {
      range.selectNodeContents(node);
      range.collapse(false);
    }
    const selection = window.getSelection();
    selection?.removeAllRanges();
    selection?.addRange(range);
    refreshActiveStyles();
    document.addEventListener("selectionchange", refreshActiveStyles);
    return () => document.removeEventListener("selectionchange", refreshActiveStyles);
  }, [refreshActiveStyles]);

  useEffect(() => {
    return () => {
      if (!closingRef.current && !switchingRef.current) {
        syncLive(false);
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [element.id, row, col]);

  const selectAllText = () => {
    const root = rootRef.current;
    if (!root) return;
    root.focus({ preventScroll: true });
    const range = document.createRange();
    range.selectNodeContents(root);
    const selection = window.getSelection();
    selection?.removeAllRanges();
    selection?.addRange(range);
    refreshActiveStyles();
  };

  const exec = (command: string, value?: string) => {
    const root = rootRef.current;
    if (!root) return;
    root.focus({ preventScroll: true });
    if (!hasExplicitDomSelection(root) && (root.textContent ?? "").length > 0) {
      selectAllText();
    }
    document.execCommand(command, false, value);
    commitChange();
    refreshActiveStyles();
  };

  const applyStyle = (style: TextStyle) => {
    exec(style === "strike" ? "strikeThrough" : style);
  };

  const applyColor = (color: string) => {
    exec("foreColor", cssColor(color, color) ?? color);
  };

  const applyList = (type: TextListType) => {
    const root = rootRef.current;
    if (!root) return;
    root.focus({ preventScroll: true });
    document.execCommand(type === "ordered" ? "insertOrderedList" : "insertUnorderedList", false);
    commitChange();
    refreshActiveStyles();
  };

  const styleActionRef = useRef(applyStyle);
  styleActionRef.current = applyStyle;
  const colorActionRef = useRef(applyColor);
  colorActionRef.current = applyColor;
  const listActionRef = useRef(applyList);
  listActionRef.current = applyList;

  useEffect(() => {
    useTextEditorBridge.getState().setController({
      elementId: element.id,
      activeStyles,
      activeLists,
      activeColor,
      onStyle: (style) => styleActionRef.current(style),
      onColor: (color) => colorActionRef.current(color),
      onList: (type) => listActionRef.current(type),
      focusEditor: () => {
        rootRef.current?.focus({ preventScroll: true });
        refreshActiveStyles();
      },
    });
  }, [element.id, activeStyles, activeLists, activeColor, refreshActiveStyles]);

  useEffect(() => {
    return () => {
      const bridge = useTextEditorBridge.getState();
      if (bridge.controller?.elementId === element.id) bridge.setController(null);
    };
  }, [element.id]);

  const bounds = tableCellBounds(element, row, col);
  if (!bounds) return null;
  const effective = tableCellEffectiveStyle(element.data, cell);
  const vClass =
    effective.vAlign === "top"
      ? "justify-start"
      : effective.vAlign === "bottom"
        ? "justify-end"
        : "justify-center";

  const editorStyle: CSSProperties = {
    background: "transparent",
    color: cssColor(effective.textColor, "#111827"),
    fontSize: effective.fontSize,
    lineHeight: effective.lineHeight,
    fontFamily: fontFamilyStack(effective.fontFamily),
    textAlign: effective.align,
  };

  return (
    <div
      className="absolute z-20"
      style={{
        left: element.x + bounds.x,
        top: element.y + bounds.y,
        width: bounds.w,
        height: bounds.h,
      }}
      onPointerDown={(event) => {
        event.stopPropagation();
        if (event.target !== rootRef.current) rootRef.current?.focus({ preventScroll: true });
      }}
      onDoubleClick={(event) => event.stopPropagation()}
    >
      <div
        className={clsx("flex h-full w-full flex-col overflow-hidden border-accent", vClass)}
        style={{
          borderWidth: Math.max(1.5, 2 / Math.max(0.2, k)),
          padding: `${TABLE_CELL_PAD_Y}px ${TABLE_CELL_PAD_X}px`,
        }}
      >
        <div
          ref={rootRef}
          contentEditable
          suppressContentEditableWarning
          role="textbox"
          aria-multiline="true"
          aria-label={`Table cell row ${row + 1} column ${col + 1}`}
          spellCheck
          data-align={effective.align}
          onInput={commitChange}
          onPaste={(event) => {
            event.preventDefault();
            event.stopPropagation();
            if (!canEdit() || !rootRef.current) return;
            const html = event.clipboardData?.getData("text/html") ?? "";
            const plain = event.clipboardData?.getData("text/plain") ?? "";
            const rich = clipboardRichText(html, plain);
            if (rich.text.length === 0 && (!rich.lists || rich.lists.length === 0)) return;
            insertCleanRichHtml(richTextToInsertHtml(rich), rich.text);
            commitChange();
            refreshActiveStyles();
          }}
          onBlur={(event) => {
            if (switchingRef.current) return;
            valueRef.current = readRoot();
            syncLive(true);
            const related = event.relatedTarget;
            if (
              related instanceof Element &&
              related.closest('[data-selection-toolbar="true"], [data-toolbar-submenu="true"]') !== null
            ) {
              return;
            }
            close();
          }}
          onKeyDown={(event) => {
            event.stopPropagation();
            if (event.key === "Escape") {
              event.preventDefault();
              close();
              return;
            }
            if (event.key === "Tab") {
              event.preventDefault();
              navigateCell(event.shiftKey ? -1 : 1);
              return;
            }
            const mod = event.metaKey || event.ctrlKey;
            if (!mod || event.altKey) return;
            const key = event.key.toLowerCase();
            if (key === "b" || key === "i" || key === "u") {
              event.preventDefault();
              applyStyle(key === "b" ? "bold" : key === "i" ? "italic" : "underline");
            }
          }}
          className="rt-content max-h-full w-full resize-none overflow-hidden whitespace-pre-wrap break-words bg-transparent outline-none [overflow-wrap:anywhere]"
          style={editorStyle}
        >
          {initialChildren}
        </div>
      </div>
    </div>
  );
}
