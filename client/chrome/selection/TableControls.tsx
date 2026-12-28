import { useRef } from "react";
import { clsx } from "clsx";
import {
  ArrowUpDown,
  BetweenHorizontalEnd,
  BetweenVerticalEnd,
  Grid2x2,
  Italic,
  List,
  ListOrdered,
  Strikethrough,
  Trash2,
  Underline,
} from "lucide-react";
import { SHAPE_FILLS, STROKE_COLORS, TEXT_COLORS } from "@shared/constants";
import { FONT_FAMILIES, fontFamilyStack, type FontFamilyId } from "@shared/fonts";
import {
  hasWholeTextList,
  hasWholeTextStyle,
  readRichText,
  stripColorMarks,
  toggleWholeTextList,
  toggleWholeTextStyle,
  wholeTextColor,
  type TextListType,
  type TextStyle,
} from "@shared/richtext";
import {
  addTableColumn,
  addTableRow,
  deleteTableColumn,
  deleteTableRow,
  patchTableCell,
  patchTableDefaultsAndClearCells,
  TABLE_MAX_COLS,
  TABLE_MAX_ROWS,
  tableCellEffectiveStyle,
} from "@shared/table";
import type { ElementPatch, TableCell, TableElement, TextVerticalAlign } from "@shared/types";
import { useTableBridge } from "@/elements/tableBridge";
import { useTextEditorBridge } from "@/elements/textEditorBridge";
import {
  ColorPalettePanel,
  NumberField,
  PopoverMenuItem,
  PopoverSection,
  RangeSlider,
  ToolbarDivider,
  ToolbarDropdownButton,
  ToolbarIconButton,
  ToolbarPopover,
  ToolbarSwatchButton,
} from "./ToolbarPrimitives";

const FONT_SIZE_PRESETS = [10, 12, 14, 16, 18, 20, 24, 28, 32, 36, 48] as const;

const LINE_HEIGHT_PRESETS = [
  { value: 1, label: "1.0" },
  { value: 1.15, label: "1.15" },
  { value: 1.35, label: "1.35" },
  { value: 1.5, label: "1.5" },
  { value: 2, label: "2.0" },
] as const;

const BOX_ALIGN_POSITIONS: readonly {
  align: "left" | "center" | "right";
  vAlign: TextVerticalAlign;
  label: string;
}[] = [
  { align: "left", vAlign: "top", label: "Top left" },
  { align: "center", vAlign: "top", label: "Top center" },
  { align: "right", vAlign: "top", label: "Top right" },
  { align: "left", vAlign: "middle", label: "Middle left" },
  { align: "center", vAlign: "middle", label: "Center" },
  { align: "right", vAlign: "middle", label: "Middle right" },
  { align: "left", vAlign: "bottom", label: "Bottom left" },
  { align: "center", vAlign: "bottom", label: "Bottom center" },
  { align: "right", vAlign: "bottom", label: "Bottom right" },
];

const TEXT_STYLE_BUTTONS: { style: TextStyle; label: string; icon?: typeof Italic }[] = [
  { style: "bold", label: "Bold" },
  { style: "italic", label: "Italic", icon: Italic },
  { style: "underline", label: "Underline", icon: Underline },
  { style: "strike", label: "Strikethrough", icon: Strikethrough },
];

const TEXT_LIST_BUTTONS: { type: TextListType; label: string; icon: typeof List }[] = [
  { type: "bullet", label: "Bulleted list", icon: List },
  { type: "ordered", label: "Numbered list", icon: ListOrdered },
];

function SquareTextAlignIcon({
  align,
  vAlign,
}: {
  align: "left" | "center" | "right";
  vAlign: TextVerticalAlign;
}) {
  const x1 = align === "left" ? 7 : align === "center" ? 7.5 : 8;
  const x2 = align === "left" ? 7 : align === "center" ? 9 : 11;
  const y1 = vAlign === "top" ? 8 : vAlign === "middle" ? 10 : 12;
  const y2 = y1 + 4;
  return (
    <svg
      viewBox="0 0 24 24"
      className="h-4 w-4"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
    >
      <rect x="3" y="3" width="18" height="18" rx="2" />
      <line x1={x1} y1={y1} x2={x1 + 9} y2={y1} />
      <line x1={x2} y1={y2} x2={x2 + 6} y2={y2} />
    </svg>
  );
}

export function TableControls({
  element,
  disabled,
  preserveFocus,
  activeMenu,
  setActiveMenu,
  patch,
}: {
  element: TableElement;
  disabled: boolean;
  preserveFocus: boolean;
  activeMenu: string | null;
  setActiveMenu: (menu: string | null) => void;
  patch: (patch: ElementPatch, live?: boolean) => void;
}) {
  const structureRef = useRef<HTMLButtonElement | null>(null);
  const fillRef = useRef<HTMLButtonElement | null>(null);
  const borderRef = useRef<HTMLButtonElement | null>(null);
  const fontRef = useRef<HTMLButtonElement | null>(null);
  const sizeRef = useRef<HTMLButtonElement | null>(null);
  const lineHeightRef = useRef<HTMLButtonElement | null>(null);
  const textColorRef = useRef<HTMLButtonElement | null>(null);
  const alignRef = useRef<HTMLButtonElement | null>(null);
  const listRef = useRef<HTMLButtonElement | null>(null);

  const rawActiveCell = useTableBridge((s) =>
    s.activeCell?.elementId === element.id ? s.activeCell : null,
  );
  const activeCell =
    rawActiveCell &&
    rawActiveCell.row >= 0 &&
    rawActiveCell.row < element.data.rows &&
    rawActiveCell.col >= 0 &&
    rawActiveCell.col < element.data.cols
      ? rawActiveCell
      : null;

  const textController = useTextEditorBridge((s) =>
    s.controller?.elementId === element.id ? s.controller : null,
  );

  const cellObj = activeCell ? element.data.cells[activeCell.row]?.[activeCell.col] : undefined;
  const effective = tableCellEffectiveStyle(element.data, cellObj);
  const familyLabel = FONT_FAMILIES.find((f) => f.id === effective.fontFamily)?.label ?? "Inter";
  const activeColor = textController
    ? textController.activeColor
    : activeCell
      ? wholeTextColor(readRichText({ text: cellObj?.text ?? "", marks: cellObj?.marks, lists: cellObj?.lists }), effective.textColor)
      : effective.textColor;
  const roundedFontSize = Math.round(effective.fontSize);
  const roundedLineHeight = Math.round(effective.lineHeight * 100) / 100;

  const toggleMenu = (key: string) => setActiveMenu(activeMenu === key ? null : key);

  const activeRichList = activeCell
    ? [readRichText({ text: cellObj?.text ?? "", marks: cellObj?.marks, lists: cellObj?.lists })]
    : element.data.cells
        .flat()
        .filter((c) => c.text.length > 0)
        .map((c) => readRichText({ text: c.text, marks: c.marks, lists: c.lists }));

  const activeStyles: Record<TextStyle, boolean> = textController
    ? {
        bold: textController.activeStyles.bold === true,
        italic: textController.activeStyles.italic === true,
        underline: textController.activeStyles.underline === true,
        strike: textController.activeStyles.strike === true,
      }
    : {
        bold: activeRichList.length > 0 && activeRichList.every((r) => hasWholeTextStyle(r, "bold")),
        italic: activeRichList.length > 0 && activeRichList.every((r) => hasWholeTextStyle(r, "italic")),
        underline: activeRichList.length > 0 && activeRichList.every((r) => hasWholeTextStyle(r, "underline")),
        strike: activeRichList.length > 0 && activeRichList.every((r) => hasWholeTextStyle(r, "strike")),
      };

  const activeLists = textController
    ? {
        bullet: textController.activeLists.bullet === true,
        ordered: textController.activeLists.ordered === true,
      }
    : {
        bullet: activeRichList.length > 0 && activeRichList.every((r) => hasWholeTextList(r, "bullet")),
        ordered: activeRichList.length > 0 && activeRichList.every((r) => hasWholeTextList(r, "ordered")),
      };

  const canApplyTextStyle = textController !== null || activeRichList.length > 0;

  const patchTarget = (cellPatch: Partial<TableCell>, tablePatch: Partial<typeof element.data>, clearKeys: (keyof TableCell)[], live?: boolean) => {
    if (activeCell) {
      const next = patchTableCell(element, activeCell.row, activeCell.col, cellPatch);
      if (next) patch(next, live);
    } else {
      patch(patchTableDefaultsAndClearCells(element, tablePatch, clearKeys), live);
    }
  };

  const handleStyle = (style: TextStyle) => {
    if (textController) {
      textController.onStyle(style);
      return;
    }
    if (activeCell && cellObj) {
      const next = toggleWholeTextStyle(readRichText(cellObj), style);
      const p = patchTableCell(element, activeCell.row, activeCell.col, { text: next.text, marks: next.marks });
      if (p) patch(p);
      return;
    }
    const nextCells = element.data.cells.map((row) =>
      row.map((cell) => {
        if (cell.text.length === 0) return cell;
        const next = toggleWholeTextStyle(readRichText(cell), style);
        return { ...cell, text: next.text, marks: next.marks };
      }),
    );
    patch({ data: { cells: nextCells } });
  };

  const handleList = (type: TextListType) => {
    if (textController) {
      textController.onList(type);
      return;
    }
    if (activeCell && cellObj) {
      const next = toggleWholeTextList(readRichText(cellObj), type);
      const p = patchTableCell(element, activeCell.row, activeCell.col, {
        text: next.text,
        marks: next.marks,
        lists: next.lists ?? [],
      });
      if (p) patch(p);
      return;
    }
    const nextCells = element.data.cells.map((row) =>
      row.map((cell) => {
        if (cell.text.length === 0) return cell;
        const next = toggleWholeTextList(readRichText(cell), type);
        return { ...cell, text: next.text, marks: next.marks, lists: next.lists ?? [] };
      }),
    );
    patch({ data: { cells: nextCells } });
  };

  const handleTextColor = (color: string, commit: boolean) => {
    if (textController) {
      textController.onColor(color);
      return;
    }
    if (activeCell && cellObj) {
      const marks = stripColorMarks(readRichText(cellObj));
      const p = patchTableCell(element, activeCell.row, activeCell.col, { textColor: color, marks });
      if (p) patch(p, !commit);
      return;
    }
    const nextCells = element.data.cells.map((row) =>
      row.map((cell) => {
        const copy: TableCell = {
          ...cell,
          marks: stripColorMarks(readRichText(cell)),
        };
        delete copy.textColor;
        return copy;
      }),
    );
    patch({ data: { textColor: color, cells: nextCells } }, !commit);
  };

  const handleFont = (fontFamily: FontFamilyId) => {
    patchTarget({ fontFamily }, { fontFamily }, ["fontFamily"]);
    if (textController) textController.focusEditor();
  };

  const handleFontSize = (fontSize: number, live?: boolean) => {
    patchTarget({ fontSize }, { fontSize }, ["fontSize"], live);
    if (textController && !live) textController.focusEditor();
  };

  const handleLineHeight = (lineHeight: number, live?: boolean) => {
    patchTarget({ lineHeight }, { lineHeight }, ["lineHeight"], live);
    if (textController && !live) textController.focusEditor();
  };

  const handleAlign = (align: "left" | "center" | "right", vAlign: TextVerticalAlign) => {
    patchTarget({ align, vAlign }, { align, vAlign }, ["align", "vAlign"]);
    if (textController) textController.focusEditor();
  };

  const insertRow = (offset: 0 | 1) => {
    const idx = activeCell ? activeCell.row + offset : element.data.rows;
    const next = addTableRow(element, idx);
    if (!next) return;
    patch(next);
    if (activeCell && offset === 0) {
      useTableBridge.getState().setActiveCell({
        elementId: element.id,
        row: activeCell.row + 1,
        col: activeCell.col,
      });
    }
  };

  const insertCol = (offset: 0 | 1) => {
    const idx = activeCell ? activeCell.col + offset : element.data.cols;
    const next = addTableColumn(element, idx);
    if (!next) return;
    patch(next);
    if (activeCell && offset === 0) {
      useTableBridge.getState().setActiveCell({
        elementId: element.id,
        row: activeCell.row,
        col: activeCell.col + 1,
      });
    }
  };

  const removeRow = () => {
    const targetRow = activeCell ? activeCell.row : element.data.rows - 1;
    const next = deleteTableRow(element, targetRow);
    if (!next) return;
    patch(next);
    const bridge = useTableBridge.getState();
    if (activeCell) {
      const nextRow = Math.min(activeCell.row, element.data.rows - 2);
      bridge.setActiveCell({ elementId: element.id, row: nextRow, col: activeCell.col });
    }
    if (bridge.editingCell?.elementId === element.id) {
      const nextRow = Math.min(bridge.editingCell.row, element.data.rows - 2);
      bridge.setEditingCell({ elementId: element.id, row: nextRow, col: bridge.editingCell.col });
    }
  };

  const removeCol = () => {
    const targetCol = activeCell ? activeCell.col : element.data.cols - 1;
    const next = deleteTableColumn(element, targetCol);
    if (!next) return;
    patch(next);
    const bridge = useTableBridge.getState();
    if (activeCell) {
      const nextCol = Math.min(activeCell.col, element.data.cols - 2);
      bridge.setActiveCell({ elementId: element.id, row: activeCell.row, col: nextCol });
    }
    if (bridge.editingCell?.elementId === element.id) {
      const nextCol = Math.min(bridge.editingCell.col, element.data.cols - 2);
      bridge.setEditingCell({ elementId: element.id, row: bridge.editingCell.row, col: nextCol });
    }
  };

  const fillSwatchColor = effective.fill ?? element.data.fill;
  const fillNone = activeCell
    ? cellObj?.fill === "transparent" || (cellObj?.fill === undefined && element.data.fillEnabled === false)
    : element.data.fillEnabled === false;

  return (
    <>
      <ToolbarIconButton
        label="Add row"
        disabled={disabled || element.data.rows >= TABLE_MAX_ROWS}
        preserveFocus={preserveFocus}
        onClick={() => insertRow(1)}
      >
        <BetweenHorizontalEnd size={16} aria-hidden />
      </ToolbarIconButton>

      <ToolbarIconButton
        label="Add column"
        disabled={disabled || element.data.cols >= TABLE_MAX_COLS}
        preserveFocus={preserveFocus}
        onClick={() => insertCol(1)}
      >
        <BetweenVerticalEnd size={16} aria-hidden />
      </ToolbarIconButton>

      <ToolbarDropdownButton
        buttonRef={structureRef}
        label="Rows & columns"
        open={activeMenu === "tableStructure"}
        disabled={disabled}
        preserveFocus={preserveFocus}
        onClick={() => toggleMenu("tableStructure")}
        leading={<Grid2x2 size={15} aria-hidden />}
        className="tabular-nums"
      >
        <span>
          {element.data.rows}×{element.data.cols}
        </span>
      </ToolbarDropdownButton>

      <ToolbarDivider />

      <ToolbarSwatchButton
        buttonRef={fillRef}
        label={activeCell ? "Cell fill" : "Table fill"}
        color={fillSwatchColor}
        noneSelected={fillNone}
        open={activeMenu === "tableFill"}
        disabled={disabled}
        preserveFocus={preserveFocus}
        onClick={() => toggleMenu("tableFill")}
      />

      <ToolbarSwatchButton
        buttonRef={borderRef}
        label="Border"
        color={element.data.borderColor}
        noneSelected={element.data.borderEnabled === false}
        ringOnly
        open={activeMenu === "tableBorder"}
        disabled={disabled}
        preserveFocus={preserveFocus}
        onClick={() => toggleMenu("tableBorder")}
      />

      <ToolbarDivider />

      <ToolbarDropdownButton
        buttonRef={fontRef}
        label="Font"
        open={activeMenu === "font"}
        disabled={disabled}
        preserveFocus={preserveFocus}
        onClick={() => toggleMenu("font")}
        style={{ fontFamily: fontFamilyStack(effective.fontFamily) }}
        className="max-w-32 truncate"
      >
        <span className="truncate">{familyLabel}</span>
      </ToolbarDropdownButton>

      <ToolbarDropdownButton
        buttonRef={sizeRef}
        label="Font size"
        open={activeMenu === "size"}
        disabled={disabled}
        preserveFocus={preserveFocus}
        onClick={() => toggleMenu("size")}
        className="tabular-nums"
      >
        <span>{roundedFontSize}</span>
      </ToolbarDropdownButton>

      <ToolbarDivider />

      <ToolbarIconButton
        buttonRef={lineHeightRef}
        label="Line spacing"
        active={activeMenu === "lineHeight"}
        disabled={disabled}
        preserveFocus={preserveFocus}
        onClick={() => toggleMenu("lineHeight")}
      >
        <ArrowUpDown size={16} aria-hidden />
      </ToolbarIconButton>

      {TEXT_STYLE_BUTTONS.map(({ style, label, icon: Icon }) => (
        <ToolbarIconButton
          key={style}
          label={label}
          active={activeStyles[style]}
          disabled={disabled || !canApplyTextStyle}
          preserveFocus={preserveFocus}
          onClick={() => handleStyle(style)}
        >
          {Icon ? (
            <Icon size={16} aria-hidden />
          ) : (
            <span
              className="inline-flex items-center justify-center font-sans text-[15px] font-black leading-none select-none"
              style={{ fontWeight: 900 }}
              aria-hidden
            >
              B
            </span>
          )}
        </ToolbarIconButton>
      ))}

      <ToolbarIconButton
        buttonRef={textColorRef}
        label="Text colour"
        active={activeMenu === "textColor"}
        disabled={disabled}
        preserveFocus={preserveFocus}
        onClick={() => toggleMenu("textColor")}
      >
        <span className="flex flex-col items-center justify-center leading-none">
          <span className="text-[13px] font-bold">A</span>
          <span
            className={clsx("mt-0.5 h-[3px] w-4 rounded-[1px]", activeColor === null && "bg-line-strong")}
            style={activeColor === null ? undefined : { backgroundColor: activeColor }}
          />
        </span>
      </ToolbarIconButton>

      <ToolbarDivider />

      <ToolbarIconButton
        buttonRef={alignRef}
        label="Alignment"
        active={activeMenu === "align"}
        disabled={disabled}
        preserveFocus={preserveFocus}
        onClick={() => toggleMenu("align")}
      >
        <SquareTextAlignIcon align={effective.align} vAlign={effective.vAlign} />
      </ToolbarIconButton>

      <ToolbarIconButton
        buttonRef={listRef}
        label="Lists"
        active={activeMenu === "list" || activeLists.bullet || activeLists.ordered}
        disabled={disabled || (!textController && activeRichList.length === 0)}
        preserveFocus={preserveFocus}
        onClick={() => toggleMenu("list")}
      >
        {activeLists.ordered ? <ListOrdered size={16} aria-hidden /> : <List size={16} aria-hidden />}
      </ToolbarIconButton>

      {/* Popovers */}
      <ToolbarPopover
        anchorRef={structureRef}
        open={activeMenu === "tableStructure"}
        onClose={() => setActiveMenu(null)}
        label="Rows and columns"
        preserveFocus={preserveFocus}
        className="w-52 p-1.5"
      >
        <PopoverSection>
          {activeCell ? `Cell R${activeCell.row + 1} · C${activeCell.col + 1}` : `Table (${element.data.rows} × ${element.data.cols})`}
        </PopoverSection>
        <PopoverMenuItem
          icon={<BetweenHorizontalEnd size={15} aria-hidden />}
          label="Insert row above"
          disabled={disabled || element.data.rows >= TABLE_MAX_ROWS}
          onClick={() => {
            insertRow(0);
            setActiveMenu(null);
          }}
        />
        <PopoverMenuItem
          icon={<BetweenHorizontalEnd size={15} aria-hidden />}
          label="Insert row below"
          disabled={disabled || element.data.rows >= TABLE_MAX_ROWS}
          onClick={() => {
            insertRow(1);
            setActiveMenu(null);
          }}
        />
        <PopoverMenuItem
          icon={<Trash2 size={15} aria-hidden />}
          label={activeCell ? `Delete row ${activeCell.row + 1}` : "Delete last row"}
          danger
          disabled={disabled || element.data.rows <= 1}
          onClick={() => {
            removeRow();
            setActiveMenu(null);
          }}
        />
        <div className="my-1 border-t border-line" />
        <PopoverMenuItem
          icon={<BetweenVerticalEnd size={15} aria-hidden />}
          label="Insert column left"
          disabled={disabled || element.data.cols >= TABLE_MAX_COLS}
          onClick={() => {
            insertCol(0);
            setActiveMenu(null);
          }}
        />
        <PopoverMenuItem
          icon={<BetweenVerticalEnd size={15} aria-hidden />}
          label="Insert column right"
          disabled={disabled || element.data.cols >= TABLE_MAX_COLS}
          onClick={() => {
            insertCol(1);
            setActiveMenu(null);
          }}
        />
        <PopoverMenuItem
          icon={<Trash2 size={15} aria-hidden />}
          label={activeCell ? `Delete column ${activeCell.col + 1}` : "Delete last column"}
          danger
          disabled={disabled || element.data.cols <= 1}
          onClick={() => {
            removeCol();
            setActiveMenu(null);
          }}
        />
      </ToolbarPopover>

      <ToolbarPopover
        anchorRef={fillRef}
        open={activeMenu === "tableFill"}
        onClose={() => setActiveMenu(null)}
        label="Fill colour"
        preserveFocus={preserveFocus}
        className="w-56"
      >
        {activeCell ? (
          <>
            <PopoverSection>{`Cell fill (R${activeCell.row + 1} C${activeCell.col + 1})`}</PopoverSection>
            <ColorPalettePanel
              label="Cell fill"
              colors={SHAPE_FILLS}
              value={cellObj?.fill ?? element.data.fill}
              disabled={disabled}
              allowNone
              noneSelected={fillNone}
              onSelectNone={() => {
                const p = patchTableCell(element, activeCell.row, activeCell.col, { fill: "transparent" });
                if (p) patch(p);
              }}
              onChange={(fill, commit) => {
                const p = patchTableCell(element, activeCell.row, activeCell.col, { fill });
                if (p) patch(p, !commit);
              }}
            />
            {cellObj?.fill !== undefined ? (
              <button
                type="button"
                onClick={() => {
                  const p = patchTableCell(element, activeCell.row, activeCell.col, { fill: undefined });
                  if (p) patch(p);
                }}
                className="mt-2 w-full cursor-pointer rounded-xs border border-line px-2 py-1 text-[12px] text-ink-soft hover:bg-surface-muted"
              >
                Reset cell fill
              </button>
            ) : null}
            <div className="mt-2.5 border-t border-line pt-2">
              <PopoverSection>Table fill</PopoverSection>
              <ColorPalettePanel
                label="Table fill"
                colors={SHAPE_FILLS}
                value={element.data.fill}
                disabled={disabled}
                allowNone
                noneSelected={element.data.fillEnabled === false}
                onSelectNone={() => patch(patchTableDefaultsAndClearCells(element, { fillEnabled: false }, ["fill"]))}
                onChange={(fill, commit) =>
                  patch(patchTableDefaultsAndClearCells(element, { fill, fillEnabled: true }, ["fill"]), !commit)
                }
              />
            </div>
          </>
        ) : (
          <>
            <PopoverSection>Table fill</PopoverSection>
            <ColorPalettePanel
              label="Table fill"
              colors={SHAPE_FILLS}
              value={element.data.fill}
              disabled={disabled}
              allowNone
              noneSelected={element.data.fillEnabled === false}
              onSelectNone={() => patch(patchTableDefaultsAndClearCells(element, { fillEnabled: false }, ["fill"]))}
              onChange={(fill, commit) =>
                patch(patchTableDefaultsAndClearCells(element, { fill, fillEnabled: true }, ["fill"]), !commit)
              }
            />
          </>
        )}
      </ToolbarPopover>

      <ToolbarPopover
        anchorRef={borderRef}
        open={activeMenu === "tableBorder"}
        onClose={() => setActiveMenu(null)}
        label="Table border"
        preserveFocus={preserveFocus}
        className="w-60"
      >
        <PopoverSection>Border</PopoverSection>
        <ColorPalettePanel
          label="Border"
          colors={STROKE_COLORS}
          value={element.data.borderColor}
          disabled={disabled}
          allowNone
          noneSelected={element.data.borderEnabled === false}
          onSelectNone={() => patch({ data: { borderEnabled: false } })}
          onChange={(borderColor, commit) =>
            patch({ data: { borderColor, borderEnabled: true } }, !commit)
          }
        />
        <div className="mt-3 border-t border-line pt-2.5">
          <RangeSlider
            label="Width"
            value={element.data.borderWidth}
            min={0}
            max={6}
            unit="px"
            disabled={disabled}
            onChange={(borderWidth, live) =>
              patch({ data: { borderWidth, borderEnabled: borderWidth > 0 } }, live)
            }
          />
        </div>
      </ToolbarPopover>

      <ToolbarPopover
        anchorRef={textColorRef}
        open={activeMenu === "textColor"}
        onClose={() => setActiveMenu(null)}
        label="Text colour"
        preserveFocus={preserveFocus}
        className="w-56"
      >
        <PopoverSection>Text colour</PopoverSection>
        <ColorPalettePanel
          label="Text colour"
          colors={TEXT_COLORS}
          value={activeColor ?? ""}
          disabled={disabled}
          onChange={(next, commit) => handleTextColor(next, commit)}
        />
      </ToolbarPopover>

      <ToolbarPopover
        anchorRef={fontRef}
        open={activeMenu === "font"}
        onClose={() => setActiveMenu(null)}
        label="Font family"
        preserveFocus={preserveFocus}
        className="w-48 p-1.5"
      >
        {FONT_FAMILIES.map((family) => (
          <button
            key={family.id}
            type="button"
            aria-pressed={effective.fontFamily === family.id}
            onClick={() => {
              handleFont(family.id);
              setActiveMenu(null);
            }}
            className={clsx(
              "flex w-full cursor-pointer items-center rounded-xs px-2.5 py-1.5 text-left text-[13px]",
              effective.fontFamily === family.id
                ? "bg-accent-soft text-accent-ink"
                : "text-ink-soft hover:bg-surface-muted hover:text-ink",
            )}
            style={{ fontFamily: family.stack }}
          >
            {family.label}
          </button>
        ))}
      </ToolbarPopover>

      <ToolbarPopover
        anchorRef={sizeRef}
        open={activeMenu === "size"}
        onClose={() => setActiveMenu(null)}
        label="Font size"
        preserveFocus={preserveFocus}
        className="w-36 p-2"
      >
        <NumberField
          label="Size"
          value={effective.fontSize}
          min={1}
          max={96}
          disabled={disabled}
          onCommit={(val, live) => handleFontSize(val, live)}
        />
        <div className="mt-2 max-h-44 overflow-y-auto border-t border-line pt-1">
          {FONT_SIZE_PRESETS.map((size) => (
            <button
              key={size}
              type="button"
              aria-pressed={roundedFontSize === size}
              onClick={() => {
                handleFontSize(size);
                setActiveMenu(null);
              }}
              className={clsx(
                "flex w-full cursor-pointer items-center rounded-xs px-2 py-1 text-left text-[12px] tabular-nums",
                roundedFontSize === size
                  ? "bg-accent-soft text-accent-ink"
                  : "text-ink-soft hover:bg-surface-muted hover:text-ink",
              )}
            >
              {size}
            </button>
          ))}
        </div>
      </ToolbarPopover>

      <ToolbarPopover
        anchorRef={lineHeightRef}
        open={activeMenu === "lineHeight"}
        onClose={() => setActiveMenu(null)}
        label="Line spacing"
        preserveFocus={preserveFocus}
        className="w-36 p-2"
      >
        <NumberField
          label="Line spacing"
          value={effective.lineHeight}
          min={1}
          max={4}
          step={0.05}
          decimals={2}
          disabled={disabled}
          onCommit={(val, live) => handleLineHeight(val, live)}
        />
        <div className="mt-2 border-t border-line pt-1">
          {LINE_HEIGHT_PRESETS.map((preset) => (
            <button
              key={preset.value}
              type="button"
              aria-pressed={Math.abs(roundedLineHeight - preset.value) < 0.02}
              onClick={() => {
                handleLineHeight(preset.value);
                setActiveMenu(null);
              }}
              className={clsx(
                "flex w-full cursor-pointer items-center rounded-xs px-2 py-1 text-left text-[12px] tabular-nums",
                Math.abs(roundedLineHeight - preset.value) < 0.02
                  ? "bg-accent-soft text-accent-ink"
                  : "text-ink-soft hover:bg-surface-muted hover:text-ink",
              )}
            >
              {preset.label}
            </button>
          ))}
        </div>
      </ToolbarPopover>

      <ToolbarPopover
        anchorRef={alignRef}
        open={activeMenu === "align"}
        onClose={() => setActiveMenu(null)}
        label="Alignment"
        preserveFocus={preserveFocus}
        className="p-1"
      >
        <div className="grid grid-cols-3 gap-0.5">
          {BOX_ALIGN_POSITIONS.map((pos) => (
            <ToolbarIconButton
              key={`${pos.vAlign}-${pos.align}`}
              label={pos.label}
              active={effective.align === pos.align && effective.vAlign === pos.vAlign}
              preserveFocus={preserveFocus}
              onClick={() => {
                handleAlign(pos.align, pos.vAlign);
                setActiveMenu(null);
              }}
            >
              <SquareTextAlignIcon align={pos.align} vAlign={pos.vAlign} />
            </ToolbarIconButton>
          ))}
        </div>
      </ToolbarPopover>

      <ToolbarPopover
        anchorRef={listRef}
        open={activeMenu === "list"}
        onClose={() => setActiveMenu(null)}
        label="Lists"
        preserveFocus={preserveFocus}
        className="p-1"
      >
        <div className="flex items-center gap-0.5">
          {TEXT_LIST_BUTTONS.map(({ type, label, icon: Icon }) => (
            <ToolbarIconButton
              key={type}
              label={label}
              active={activeLists[type]}
              preserveFocus={preserveFocus}
              onClick={() => {
                handleList(type);
                setActiveMenu(null);
              }}
            >
              <Icon size={16} aria-hidden />
            </ToolbarIconButton>
          ))}
        </div>
      </ToolbarPopover>
    </>
  );
}
