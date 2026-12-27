import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { clsx } from "clsx";
import {
  AlignCenter,
  AlignLeft,
  AlignRight,
  ArrowDownToLine,
  ArrowLeftRight,
  ArrowRight,
  ArrowUpDown,
  ArrowUpToLine,
  Captions,
  Circle,
  Copy,
  Crop,
  Diamond,
  EyeOff,
  Group,
  Italic,
  List,
  ListOrdered,
  Lock,
  LockOpen,
  Minus,
  MoreHorizontal,
  Palette,
  Pencil,
  Pin,
  PinOff,
  Play,
  RectangleHorizontal,
  RefreshCw,
  RotateCcw,
  SlidersHorizontal,
  Square,
  Strikethrough,
  Trash2,
  Triangle,
  Type,
  Underline,
  Ungroup,
  Check,
} from "lucide-react";
import {
  FLASHCARD_BACK_COLOR,
  FLASHCARD_COLORS,
  FLASHCARD_FRONT_COLOR,
  SHAPE_FILLS,
  STICKY_COLORS,
  STROKE_COLORS,
  TEXT_COLORS,
} from "@shared/constants";
import {
  elementVisibility,
  isElementLocked,
  isElementLockedForAll,
  isElementPinned,
  pinPatch,
  visibilityPatch,
} from "@shared/elements";
import { FONT_FAMILIES, fontFamilyStack, type FontFamilyId } from "@shared/fonts";
import { selectionGroupId } from "@shared/groups";
import { applyImageCropShapePatch, isImageCropped, resetImageCropPatch } from "@shared/imageCrop";
import { can } from "@shared/permissions";
import {
  hasWholeTextList,
  hasWholeTextStyle,
  readRichText,
  stripColorMarks,
  toggleWholeTextList,
  toggleWholeTextStyle,
  type TextListType,
  type TextStyle,
} from "@shared/richtext";
import type { StrokeDash } from "@shared/stroke";
import type {
  ArrowElement,
  AudioElement,
  Element,
  ElementPatch,
  ElementVisibility,
  FreehandElement,
  ImageCropShape,
  ImageElement,
  ShapeElement,
  StickyColor,
  StickyElement,
  TextElement,
  VideoElement,
  WidgetElement,
} from "@shared/types";
import { formatDuration } from "@shared/widgets";
import { Field, Input } from "@/components/Field";
import { useImageCropBridge } from "@/elements/imageCropBridge";
import { useTextEditorBridge } from "@/elements/textEditorBridge";
import { selectSelectedElements, useBoardStore } from "@/store/boardStore";
import { useGestureStore } from "@/store/gestureStore";
import { useUiStore } from "@/store/uiStore";
import { useViewportStore, viewportSize } from "@/store/viewportStore";
import { WIDGET_KIND_META, controlSpecs, useWidgetControl } from "@/widgets/widgetBase";
import {
  ColorPalettePanel,
  DraftInput,
  NumberField,
  PopoverMenuItem,
  PopoverSection,
  Segmented,
  ToolbarDivider,
  ToolbarDropdownButton,
  ToolbarIconButton,
  ToolbarPopover,
  ToolbarSwatchButton,
} from "./selection/ToolbarPrimitives";
import { WidgetEditorContent } from "./selection/WidgetPopoverEditors";
import { placeSelectionToolbar, selectionWorldBounds } from "./selection/toolbarPosition";

const STICKY_ORDER: StickyColor[] = ["yellow", "green", "blue", "pink", "orange", "purple"];

const FONT_SIZE_PRESETS = [10, 12, 14, 16, 18, 20, 24, 28, 32, 36, 48, 64, 72] as const;

const LINE_HEIGHT_PRESETS = [
  { value: 1, label: "1.0" },
  { value: 1.15, label: "1.15" },
  { value: 1.35, label: "1.35" },
  { value: 1.5, label: "1.5" },
  { value: 2, label: "2.0" },
  { value: 2.5, label: "2.5" },
] as const;

const ALIGN_ITEMS = [
  { value: "left", label: "Align left", icon: AlignLeft },
  { value: "center", label: "Align center", icon: AlignCenter },
  { value: "right", label: "Align right", icon: AlignRight },
] as const;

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

const SHAPE_OPTIONS = [
  { value: "rect", label: "Rectangle", icon: Square },
  { value: "ellipse", label: "Ellipse", icon: Circle },
  { value: "triangle", label: "Triangle", icon: Triangle },
  { value: "diamond", label: "Diamond", icon: Diamond },
] as const;

const STROKE_DASH_OPTIONS: readonly { value: StrokeDash; label: string }[] = [
  { value: "solid", label: "Solid" },
  { value: "dashed", label: "Dashed" },
  { value: "dotted", label: "Dotted" },
];

const ARROWHEAD_OPTIONS = [
  { value: "end", label: "Arrow", icon: ArrowRight },
  { value: "both", label: "Double arrow", icon: ArrowLeftRight },
  { value: "none", label: "Plain line", icon: Minus },
] as const;

const CROP_SHAPE_OPTIONS: readonly { value: ImageCropShape; label: string; icon: typeof Square }[] = [
  { value: "rect", label: "Rectangle", icon: RectangleHorizontal },
  { value: "square", label: "Square (1:1)", icon: Square },
  { value: "circle", label: "Circle", icon: Circle },
  { value: "diamond", label: "Diamond", icon: Diamond },
];

const VISIBILITY_OPTIONS: readonly { value: ElementVisibility; label: string }[] = [
  { value: "everyone", label: "Everyone" },
  { value: "teacher", label: "Teacher" },
  { value: "locked", label: "Locked" },
];

function isWidgetElement(element: Element): element is WidgetElement {
  return (
    element.kind === "quiz" ||
    element.kind === "flashcards" ||
    element.kind === "wheel" ||
    element.kind === "matching" ||
    element.kind === "scramble" ||
    element.kind === "fill-gaps" ||
    element.kind === "timer"
  );
}

// ---------- Text Formatting Controls (used by Text, Sticky, and Shape) ----------

function TextFormattingControls({
  element,
  disabled,
  preserveFocus,
  activeMenu,
  setActiveMenu,
  patch,
  compactInSubmenu = false,
}: {
  element: StickyElement | TextElement | ShapeElement;
  disabled: boolean;
  preserveFocus: boolean;
  activeMenu: string | null;
  setActiveMenu: (menu: string | null) => void;
  patch: (patch: ElementPatch, live?: boolean) => void;
  compactInSubmenu?: boolean;
}) {
  const textController = useTextEditorBridge((s) =>
    s.controller?.elementId === element.id ? s.controller : null,
  );

  const fontRef = useRef<HTMLButtonElement | null>(null);
  const sizeRef = useRef<HTMLButtonElement | null>(null);
  const lineHeightRef = useRef<HTMLButtonElement | null>(null);
  const textColorRef = useRef<HTMLButtonElement | null>(null);
  const alignRef = useRef<HTMLButtonElement | null>(null);
  const listRef = useRef<HTMLButtonElement | null>(null);

  const rich = readRichText(element.data);
  const activeFamily = element.data.fontFamily ?? "sans";
  const familyLabel = FONT_FAMILIES.find((f) => f.id === activeFamily)?.label ?? "Inter";
  const fontSize = element.kind === "text" ? element.data.fontSize : (element.data.fontSize ?? 16);
  const roundedFontSize = Math.round(fontSize);
  const maxFontSize = element.kind === "text" ? 400 : 96;
  const lineHeight = element.kind === "sticky" ? (element.data.lineHeight ?? 1.375) : (element.data.lineHeight ?? 1.35);
  const roundedLineHeight = Math.round(lineHeight * 100) / 100;
  const align =
    element.kind === "shape"
      ? (element.data.align ?? "center")
      : element.kind === "sticky"
        ? (element.data.align ?? "left")
        : element.data.align;
  const AlignIcon = ALIGN_ITEMS.find((item) => item.value === align)?.icon ?? AlignLeft;
  const baseColor = element.kind === "text" ? element.data.color : (element.data.textColor ?? "#111827");

  const activeStyles: Record<TextStyle, boolean> = textController
    ? {
        bold: textController.activeStyles.bold === true,
        italic: textController.activeStyles.italic === true,
        underline: textController.activeStyles.underline === true,
        strike: textController.activeStyles.strike === true,
      }
    : {
        bold: hasWholeTextStyle(rich, "bold"),
        italic: hasWholeTextStyle(rich, "italic"),
        underline: hasWholeTextStyle(rich, "underline"),
        strike: hasWholeTextStyle(rich, "strike"),
      };

  const activeLists = textController
    ? {
        bullet: textController.activeLists.bullet === true,
        ordered: textController.activeLists.ordered === true,
      }
    : {
        bullet: hasWholeTextList(rich, "bullet"),
        ordered: hasWholeTextList(rich, "ordered"),
      };

  const toggleMenu = (key: string) => setActiveMenu(activeMenu === key ? null : key);

  const handleStyle = (style: TextStyle) => {
    if (textController) {
      textController.onStyle(style);
      return;
    }
    const next = toggleWholeTextStyle(rich, style);
    patch({ data: { text: next.text, marks: next.marks } });
  };

  const handleList = (type: TextListType) => {
    if (textController) {
      textController.onList(type);
      return;
    }
    const next = toggleWholeTextList(rich, type);
    patch({ data: { text: next.text, marks: next.marks, lists: next.lists ?? [] } });
  };

  const handleColor = (color: string, commit: boolean) => {
    if (textController) {
      textController.onColor(color);
      return;
    }
    const marks = stripColorMarks(rich);
    const data = element.kind === "text" ? { color, marks } : { textColor: color, marks };
    patch({ data }, !commit);
  };

  const handleFont = (fontFamily: FontFamilyId) => {
    patch({ data: { fontFamily } });
    if (textController) textController.focusEditor();
  };

  const handleFontSize = (nextSize: number, live?: boolean) => {
    patch({ data: { fontSize: nextSize } }, live);
    if (textController && !live) textController.focusEditor();
  };

  const handleLineHeight = (nextLineHeight: number, live?: boolean) => {
    patch({ data: { lineHeight: nextLineHeight } }, live);
    if (textController && !live) textController.focusEditor();
  };

  const handleAlign = (nextAlign: "left" | "center" | "right") => {
    patch({ data: { align: nextAlign } });
    if (textController) textController.focusEditor();
  };

  if (compactInSubmenu) {
    return (
      <div className="flex w-64 flex-col gap-3">
        <Field label="Font">
          <div className="grid grid-cols-2 gap-1">
            {FONT_FAMILIES.map((family) => (
              <button
                key={family.id}
                type="button"
                aria-pressed={activeFamily === family.id}
                disabled={disabled}
                onClick={() => handleFont(family.id)}
                style={{ fontFamily: family.stack }}
                className={clsx(
                  "cursor-pointer truncate rounded-xs border px-2 py-1 text-left text-[12px]",
                  activeFamily === family.id
                    ? "border-accent bg-accent-soft text-accent-ink"
                    : "border-line bg-surface text-ink-soft hover:bg-surface-muted",
                )}
              >
                {family.label}
              </button>
            ))}
          </div>
        </Field>
        <div className="grid grid-cols-2 gap-2">
          <NumberField
            label="Font size"
            value={fontSize}
            min={1}
            max={maxFontSize}
            disabled={disabled}
            onCommit={handleFontSize}
          />
          <NumberField
            label="Line spacing"
            value={lineHeight}
            min={1}
            max={4}
            step={0.05}
            decimals={2}
            disabled={disabled}
            onCommit={handleLineHeight}
          />
        </div>
        <div>
          <span className="mb-1.5 block text-[12px] font-medium text-ink-soft">Style & list</span>
          <div className="flex flex-wrap items-center gap-1">
            {TEXT_STYLE_BUTTONS.map(({ style, label, icon: Icon }) => {
              const active = activeStyles[style];
              return (
                <button
                  key={style}
                  type="button"
                  title={label}
                  aria-label={label}
                  aria-pressed={active}
                  disabled={disabled || (!textController && rich.text.length === 0)}
                  onClick={() => handleStyle(style)}
                  className={clsx(
                    "flex h-7 w-7 cursor-pointer items-center justify-center rounded-xs border",
                    active
                      ? "border-accent bg-accent-soft text-accent-ink"
                      : "border-line bg-surface text-ink-soft hover:bg-surface-muted",
                    (disabled || (!textController && rich.text.length === 0)) && "cursor-not-allowed opacity-50",
                  )}
                >
                  {Icon ? <Icon size={14} aria-hidden /> : <span className="text-[13px] font-black">B</span>}
                </button>
              );
            })}
            <span className="mx-0.5 h-6 w-px bg-line" aria-hidden />
            {TEXT_LIST_BUTTONS.map(({ type, label, icon: Icon }) => {
              const active = activeLists[type];
              return (
                <button
                  key={type}
                  type="button"
                  title={label}
                  aria-label={label}
                  aria-pressed={active}
                  disabled={disabled}
                  onClick={() => handleList(type)}
                  className={clsx(
                    "flex h-7 w-7 cursor-pointer items-center justify-center rounded-xs border",
                    active
                      ? "border-accent bg-accent-soft text-accent-ink"
                      : "border-line bg-surface text-ink-soft hover:bg-surface-muted",
                    disabled && "cursor-not-allowed opacity-50",
                  )}
                >
                  <Icon size={14} aria-hidden />
                </button>
              );
            })}
          </div>
        </div>
        <Segmented
          label="Align"
          value={align}
          options={ALIGN_ITEMS.map((item) => ({ value: item.value, label: item.value[0]!.toUpperCase() + item.value.slice(1) }))}
          disabled={disabled}
          onChange={handleAlign}
        />
        <div>
          <PopoverSection>Text colour</PopoverSection>
          <ColorPalettePanel
            label="Text colour"
            colors={TEXT_COLORS}
            value={baseColor}
            disabled={disabled}
            onChange={handleColor}
          />
        </div>
      </div>
    );
  }

  return (
    <>
      <ToolbarDropdownButton
        buttonRef={fontRef}
        label="Font"
        open={activeMenu === "font"}
        disabled={disabled}
        preserveFocus={preserveFocus}
        onClick={() => toggleMenu("font")}
        style={{ fontFamily: fontFamilyStack(activeFamily) }}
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

      {TEXT_STYLE_BUTTONS.map(({ style, label, icon: Icon }) => {
        const active = activeStyles[style];
        return (
          <ToolbarIconButton
            key={style}
            label={label}
            active={active}
            disabled={disabled || (!textController && rich.text.length === 0)}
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
        );
      })}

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
          <span className="mt-0.5 h-[3px] w-4 rounded-[1px]" style={{ backgroundColor: baseColor }} />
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
        <AlignIcon size={16} aria-hidden />
      </ToolbarIconButton>

      <ToolbarIconButton
        buttonRef={listRef}
        label="Lists"
        active={activeMenu === "list" || activeLists.bullet || activeLists.ordered}
        disabled={disabled}
        preserveFocus={preserveFocus}
        onClick={() => toggleMenu("list")}
      >
        {activeLists.ordered ? <ListOrdered size={16} aria-hidden /> : <List size={16} aria-hidden />}
      </ToolbarIconButton>

      {/* Submenus */}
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
            aria-pressed={activeFamily === family.id}
            onClick={() => {
              handleFont(family.id);
              setActiveMenu(null);
            }}
            className={clsx(
              "flex w-full cursor-pointer items-center rounded-xs px-2.5 py-1.5 text-left text-[13px]",
              activeFamily === family.id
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
          value={fontSize}
          min={1}
          max={maxFontSize}
          disabled={disabled}
          onCommit={(val, live) => handleFontSize(val, live)}
        />
        <div className="mt-2 max-h-44 overflow-y-auto border-t border-line pt-1">
          {FONT_SIZE_PRESETS.filter((s) => s <= maxFontSize).map((size) => (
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
          value={lineHeight}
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
          value={baseColor}
          disabled={disabled}
          onChange={(next, commit) => handleColor(next, commit)}
        />
      </ToolbarPopover>

      <ToolbarPopover
        anchorRef={alignRef}
        open={activeMenu === "align"}
        onClose={() => setActiveMenu(null)}
        label="Alignment"
        preserveFocus={preserveFocus}
        className="w-36 p-1.5"
      >
        {ALIGN_ITEMS.map(({ value, label, icon: Icon }) => (
          <PopoverMenuItem
            key={value}
            icon={<Icon size={15} aria-hidden />}
            label={label}
            active={align === value}
            onClick={() => {
              handleAlign(value);
              setActiveMenu(null);
            }}
          />
        ))}
      </ToolbarPopover>

      <ToolbarPopover
        anchorRef={listRef}
        open={activeMenu === "list"}
        onClose={() => setActiveMenu(null)}
        label="Lists"
        preserveFocus={preserveFocus}
        className="w-40 p-1.5"
      >
        {TEXT_LIST_BUTTONS.map(({ type, label, icon: Icon }) => (
          <PopoverMenuItem
            key={type}
            icon={<Icon size={15} aria-hidden />}
            label={label}
            active={activeLists[type]}
            onClick={() => {
              handleList(type);
              setActiveMenu(null);
            }}
          />
        ))}
      </ToolbarPopover>
    </>
  );
}

// ---------- Per-Kind Bar Sections ----------

function StickyControls({
  element,
  disabled,
  preserveFocus,
  activeMenu,
  setActiveMenu,
  patch,
}: {
  element: StickyElement;
  disabled: boolean;
  preserveFocus: boolean;
  activeMenu: string | null;
  setActiveMenu: (menu: string | null) => void;
  patch: (patch: ElementPatch, live?: boolean) => void;
}) {
  const fillRef = useRef<HTMLButtonElement | null>(null);
  const fill = element.data.fill ?? STICKY_COLORS[element.data.color];

  return (
    <>
      <ToolbarSwatchButton
        buttonRef={fillRef}
        label="Sticky colour"
        color={fill}
        open={activeMenu === "stickyFill"}
        disabled={disabled}
        preserveFocus={preserveFocus}
        onClick={() => setActiveMenu(activeMenu === "stickyFill" ? null : "stickyFill")}
      />
      <ToolbarDivider />
      <TextFormattingControls
        element={element}
        disabled={disabled}
        preserveFocus={preserveFocus}
        activeMenu={activeMenu}
        setActiveMenu={setActiveMenu}
        patch={patch}
      />

      <ToolbarPopover
        anchorRef={fillRef}
        open={activeMenu === "stickyFill"}
        onClose={() => setActiveMenu(null)}
        label="Sticky colour"
        preserveFocus={preserveFocus}
        className="w-56"
      >
        <PopoverSection>Sticky colour</PopoverSection>
        <ColorPalettePanel
          label="Sticky colour"
          colors={STICKY_ORDER.map((c) => STICKY_COLORS[c])}
          value={fill}
          disabled={disabled}
          onChange={(next, commit) => {
            const rgb = next.slice(0, 7).toLowerCase();
            const preset = STICKY_ORDER.find((c) => STICKY_COLORS[c].toLowerCase() === rgb);
            if (preset !== undefined) patch({ data: { color: preset, fill: next } }, !commit);
            else patch({ data: { fill: next } }, !commit);
          }}
        />
      </ToolbarPopover>
    </>
  );
}

function ShapeStylePanel({
  element,
  disabled,
  patch,
}: {
  element: ShapeElement;
  disabled: boolean;
  patch: (patch: ElementPatch, live?: boolean) => void;
}) {
  return (
    <div className="flex w-60 flex-col gap-3">
      <div>
        <PopoverSection>Shape</PopoverSection>
        <div className="grid grid-cols-4 gap-1">
          {SHAPE_OPTIONS.map(({ value, label, icon: Icon }) => (
            <button
              key={value}
              type="button"
              title={label}
              aria-label={label}
              aria-pressed={element.data.shape === value}
              disabled={disabled}
              onClick={() => patch({ data: { shape: value } })}
              className={clsx(
                "flex h-8 cursor-pointer items-center justify-center rounded-xs border",
                element.data.shape === value
                  ? "border-accent bg-accent-soft text-accent-ink"
                  : "border-line bg-surface text-ink-soft hover:bg-surface-muted",
              )}
            >
              <Icon size={15} aria-hidden />
            </button>
          ))}
        </div>
      </div>
      <div>
        <PopoverSection>Fill</PopoverSection>
        <ColorPalettePanel
          label="Fill"
          colors={SHAPE_FILLS}
          value={element.data.fill}
          disabled={disabled}
          allowNone
          noneSelected={element.data.fillEnabled === false}
          onSelectNone={() => patch({ data: { fillEnabled: false } })}
          onChange={(fill, commit) => patch({ data: { fill, fillEnabled: true } }, !commit)}
        />
      </div>
      <div>
        <PopoverSection>Stroke</PopoverSection>
        <ColorPalettePanel
          label="Stroke"
          colors={STROKE_COLORS}
          value={element.data.stroke}
          disabled={disabled}
          allowNone
          noneSelected={element.data.strokeEnabled === false}
          onSelectNone={() => patch({ data: { strokeEnabled: false } })}
          onChange={(stroke, commit) => patch({ data: { stroke, strokeEnabled: true } }, !commit)}
        />
      </div>
      <div className="grid grid-cols-2 gap-2">
        <NumberField
          label="Stroke width"
          value={element.data.strokeWidth}
          min={0}
          max={8}
          disabled={disabled}
          onCommit={(strokeWidth, live) => patch({ data: { strokeWidth } }, live)}
        />
        {element.data.shape === "rect" ? (
          <NumberField
            label="Corner radius"
            value={element.data.radius ?? 0}
            min={0}
            max={200}
            disabled={disabled}
            onCommit={(radius, live) => patch({ data: { radius } }, live)}
          />
        ) : null}
      </div>
      <Segmented
        label="Stroke style"
        value={element.data.strokeDash ?? "solid"}
        options={STROKE_DASH_OPTIONS}
        disabled={disabled}
        onChange={(strokeDash) => patch({ data: { strokeDash } })}
      />
    </div>
  );
}

function ShapeControls({
  element,
  disabled,
  isEditingText,
  activeMenu,
  setActiveMenu,
  patch,
}: {
  element: ShapeElement;
  disabled: boolean;
  isEditingText: boolean;
  activeMenu: string | null;
  setActiveMenu: (menu: string | null) => void;
  patch: (patch: ElementPatch, live?: boolean) => void;
}) {
  const shapeKindRef = useRef<HTMLButtonElement | null>(null);
  const fillRef = useRef<HTMLButtonElement | null>(null);
  const strokeRef = useRef<HTMLButtonElement | null>(null);
  const strokeStyleRef = useRef<HTMLButtonElement | null>(null);
  const shapeTextRef = useRef<HTMLButtonElement | null>(null);
  const shapeStyleRef = useRef<HTMLButtonElement | null>(null);
  const setEditing = useBoardStore((s) => s.setEditing);

  const ShapeIcon = SHAPE_OPTIONS.find((opt) => opt.value === element.data.shape)?.icon ?? Square;

  if (isEditingText) {
    return (
      <>
        <TextFormattingControls
          element={element}
          disabled={disabled}
          preserveFocus
          activeMenu={activeMenu}
          setActiveMenu={setActiveMenu}
          patch={patch}
        />
        <ToolbarDivider />
        <ToolbarIconButton
          buttonRef={shapeStyleRef}
          label="Shape style"
          active={activeMenu === "shapeStyle"}
          disabled={disabled}
          preserveFocus
          onClick={() => setActiveMenu(activeMenu === "shapeStyle" ? null : "shapeStyle")}
        >
          <Palette size={16} aria-hidden />
        </ToolbarIconButton>
        <ToolbarPopover
          anchorRef={shapeStyleRef}
          open={activeMenu === "shapeStyle"}
          onClose={() => setActiveMenu(null)}
          label="Shape style"
          preserveFocus
        >
          <ShapeStylePanel element={element} disabled={disabled} patch={patch} />
        </ToolbarPopover>
      </>
    );
  }

  return (
    <>
      <ToolbarDropdownButton
        buttonRef={shapeKindRef}
        label="Shape"
        open={activeMenu === "shapeKind"}
        disabled={disabled}
        onClick={() => setActiveMenu(activeMenu === "shapeKind" ? null : "shapeKind")}
        leading={<ShapeIcon size={16} aria-hidden />}
      />

      <ToolbarDivider />

      <ToolbarSwatchButton
        buttonRef={fillRef}
        label="Fill colour"
        color={element.data.fill}
        noneSelected={element.data.fillEnabled === false}
        open={activeMenu === "shapeFill"}
        disabled={disabled}
        onClick={() => setActiveMenu(activeMenu === "shapeFill" ? null : "shapeFill")}
      />

      <ToolbarSwatchButton
        buttonRef={strokeRef}
        label="Stroke colour"
        color={element.data.stroke}
        noneSelected={element.data.strokeEnabled === false}
        ringOnly
        open={activeMenu === "shapeStroke"}
        disabled={disabled}
        onClick={() => setActiveMenu(activeMenu === "shapeStroke" ? null : "shapeStroke")}
      />

      <ToolbarIconButton
        buttonRef={strokeStyleRef}
        label="Stroke & corners"
        active={activeMenu === "shapeStrokeStyle"}
        disabled={disabled}
        onClick={() => setActiveMenu(activeMenu === "shapeStrokeStyle" ? null : "shapeStrokeStyle")}
      >
        <SlidersHorizontal size={16} aria-hidden />
      </ToolbarIconButton>

      <ToolbarDivider />

      <ToolbarIconButton
        buttonRef={shapeTextRef}
        label="Text formatting"
        active={activeMenu === "shapeText"}
        disabled={disabled}
        onClick={() => setActiveMenu(activeMenu === "shapeText" ? null : "shapeText")}
      >
        <Type size={16} aria-hidden />
      </ToolbarIconButton>

      <ToolbarPopover
        anchorRef={shapeKindRef}
        open={activeMenu === "shapeKind"}
        onClose={() => setActiveMenu(null)}
        label="Shape type"
        className="w-40 p-1.5"
      >
        {SHAPE_OPTIONS.map(({ value, label, icon: Icon }) => (
          <PopoverMenuItem
            key={value}
            icon={<Icon size={15} aria-hidden />}
            label={label}
            active={element.data.shape === value}
            onClick={() => {
              patch({ data: { shape: value } });
              setActiveMenu(null);
            }}
          />
        ))}
      </ToolbarPopover>

      <ToolbarPopover
        anchorRef={fillRef}
        open={activeMenu === "shapeFill"}
        onClose={() => setActiveMenu(null)}
        label="Shape fill"
        className="w-56"
      >
        <PopoverSection>Fill</PopoverSection>
        <ColorPalettePanel
          label="Fill"
          colors={SHAPE_FILLS}
          value={element.data.fill}
          disabled={disabled}
          allowNone
          noneSelected={element.data.fillEnabled === false}
          onSelectNone={() => patch({ data: { fillEnabled: false } })}
          onChange={(fill, commit) => patch({ data: { fill, fillEnabled: true } }, !commit)}
        />
      </ToolbarPopover>

      <ToolbarPopover
        anchorRef={strokeRef}
        open={activeMenu === "shapeStroke"}
        onClose={() => setActiveMenu(null)}
        label="Shape stroke"
        className="w-56"
      >
        <PopoverSection>Stroke</PopoverSection>
        <ColorPalettePanel
          label="Stroke"
          colors={STROKE_COLORS}
          value={element.data.stroke}
          disabled={disabled}
          allowNone
          noneSelected={element.data.strokeEnabled === false}
          onSelectNone={() => patch({ data: { strokeEnabled: false } })}
          onChange={(stroke, commit) => patch({ data: { stroke, strokeEnabled: true } }, !commit)}
        />
      </ToolbarPopover>

      <ToolbarPopover
        anchorRef={strokeStyleRef}
        open={activeMenu === "shapeStrokeStyle"}
        onClose={() => setActiveMenu(null)}
        label="Stroke and corner style"
        className="w-56"
      >
        <div className="flex flex-col gap-3">
          <NumberField
            label="Stroke width"
            value={element.data.strokeWidth}
            min={0}
            max={8}
            disabled={disabled}
            onCommit={(strokeWidth, live) => patch({ data: { strokeWidth } }, live)}
          />
          {element.data.shape === "rect" ? (
            <NumberField
              label="Corner radius"
              value={element.data.radius ?? 0}
              min={0}
              max={200}
              disabled={disabled}
              onCommit={(radius, live) => patch({ data: { radius } }, live)}
            />
          ) : null}
          <Segmented
            label="Stroke style"
            value={element.data.strokeDash ?? "solid"}
            options={STROKE_DASH_OPTIONS}
            disabled={disabled}
            onChange={(strokeDash) => patch({ data: { strokeDash } })}
          />
        </div>
      </ToolbarPopover>

      <ToolbarPopover
        anchorRef={shapeTextRef}
        open={activeMenu === "shapeText"}
        onClose={() => setActiveMenu(null)}
        label="Shape text"
      >
        <div className="mb-2 flex items-center justify-between border-b border-line pb-2">
          <span className="text-[12px] font-semibold text-ink">Shape text</span>
          <button
            type="button"
            disabled={disabled}
            onClick={() => {
              setActiveMenu(null);
              setEditing(element.id);
            }}
            className="inline-flex cursor-pointer items-center gap-1 rounded-xs bg-accent-soft px-2 py-1 text-[11px] font-medium text-accent-ink hover:opacity-90 disabled:opacity-40"
          >
            <Pencil size={11} aria-hidden />
            <span>Edit text</span>
          </button>
        </div>
        <TextFormattingControls
          element={element}
          disabled={disabled}
          preserveFocus={false}
          activeMenu={activeMenu}
          setActiveMenu={setActiveMenu}
          patch={patch}
          compactInSubmenu
        />
      </ToolbarPopover>
    </>
  );
}

function StrokeControls({
  element,
  maxWidth,
  disabled,
  activeMenu,
  setActiveMenu,
  patch,
}: {
  element: ArrowElement | FreehandElement;
  maxWidth: number;
  disabled: boolean;
  activeMenu: string | null;
  setActiveMenu: (menu: string | null) => void;
  patch: (patch: ElementPatch, live?: boolean) => void;
}) {
  const strokeRef = useRef<HTMLButtonElement | null>(null);
  const styleRef = useRef<HTMLButtonElement | null>(null);
  const arrowheadRef = useRef<HTMLButtonElement | null>(null);

  const activeArrowhead =
    element.kind === "arrow"
      ? ARROWHEAD_OPTIONS.find((o) => o.value === element.data.arrowhead) ?? ARROWHEAD_OPTIONS[0]
      : null;

  return (
    <>
      <ToolbarSwatchButton
        buttonRef={strokeRef}
        label="Stroke colour"
        color={element.data.stroke}
        ringOnly
        open={activeMenu === "strokeColor"}
        disabled={disabled}
        onClick={() => setActiveMenu(activeMenu === "strokeColor" ? null : "strokeColor")}
      />

      <ToolbarDropdownButton
        buttonRef={styleRef}
        label="Stroke style"
        open={activeMenu === "strokeStyle"}
        disabled={disabled}
        onClick={() => setActiveMenu(activeMenu === "strokeStyle" ? null : "strokeStyle")}
        leading={<SlidersHorizontal size={15} aria-hidden />}
      >
        <span className="tabular-nums">{element.data.strokeWidth}px</span>
      </ToolbarDropdownButton>

      {element.kind === "arrow" && activeArrowhead ? (
        <ToolbarDropdownButton
          buttonRef={arrowheadRef}
          label="Arrowhead"
          open={activeMenu === "arrowhead"}
          disabled={disabled}
          onClick={() => setActiveMenu(activeMenu === "arrowhead" ? null : "arrowhead")}
          leading={<activeArrowhead.icon size={15} aria-hidden />}
        />
      ) : null}

      <ToolbarPopover
        anchorRef={strokeRef}
        open={activeMenu === "strokeColor"}
        onClose={() => setActiveMenu(null)}
        label="Stroke colour"
        className="w-56"
      >
        <PopoverSection>Stroke</PopoverSection>
        <ColorPalettePanel
          label="Stroke"
          colors={STROKE_COLORS}
          value={element.data.stroke}
          disabled={disabled}
          onChange={(stroke, commit) => patch({ data: { stroke } }, !commit)}
        />
      </ToolbarPopover>

      <ToolbarPopover
        anchorRef={styleRef}
        open={activeMenu === "strokeStyle"}
        onClose={() => setActiveMenu(null)}
        label="Stroke width and style"
        className="w-52"
      >
        <div className="flex flex-col gap-3">
          <NumberField
            label="Stroke width"
            value={element.data.strokeWidth}
            min={1}
            max={maxWidth}
            disabled={disabled}
            onCommit={(strokeWidth, live) => patch({ data: { strokeWidth } }, live)}
          />
          <Segmented
            label="Stroke style"
            value={element.data.strokeDash ?? "solid"}
            options={STROKE_DASH_OPTIONS}
            disabled={disabled}
            onChange={(strokeDash) => patch({ data: { strokeDash } })}
          />
        </div>
      </ToolbarPopover>

      {element.kind === "arrow" ? (
        <ToolbarPopover
          anchorRef={arrowheadRef}
          open={activeMenu === "arrowhead"}
          onClose={() => setActiveMenu(null)}
          label="Arrow type"
          className="w-40 p-1.5"
        >
          {ARROWHEAD_OPTIONS.map(({ value, label, icon: Icon }) => (
            <PopoverMenuItem
              key={value}
              icon={<Icon size={15} aria-hidden />}
              label={label}
              active={element.data.arrowhead === value}
              onClick={() => {
                patch({ data: { arrowhead: value } });
                setActiveMenu(null);
              }}
            />
          ))}
        </ToolbarPopover>
      ) : null}
    </>
  );
}

function ImageControls({
  element,
  disabled,
  activeMenu,
  setActiveMenu,
  patch,
}: {
  element: ImageElement;
  disabled: boolean;
  activeMenu: string | null;
  setActiveMenu: (menu: string | null) => void;
  patch: (patch: ElementPatch, live?: boolean) => void;
}) {
  const shapeRef = useRef<HTMLButtonElement | null>(null);
  const altRef = useRef<HTMLButtonElement | null>(null);
  const setEditing = useBoardStore((s) => s.setEditing);
  const openMediaDialog = useUiStore((s) => s.openMediaDialog);

  const cropLocked = disabled || isElementPinned(element) || !element.data.url;
  const activeShape = element.data.crop?.shape ?? "rect";
  const cropped = isImageCropped(element.data.crop);
  const ActiveShapeIcon = CROP_SHAPE_OPTIONS.find((s) => s.value === activeShape)?.icon ?? RectangleHorizontal;

  return (
    <>
      <ToolbarIconButton
        label="Crop image"
        disabled={cropLocked}
        onClick={() => setEditing(element.id)}
      >
        <Crop size={16} aria-hidden />
      </ToolbarIconButton>

      <ToolbarDropdownButton
        buttonRef={shapeRef}
        label="Crop shape"
        open={activeMenu === "cropShape"}
        disabled={cropLocked}
        onClick={() => setActiveMenu(activeMenu === "cropShape" ? null : "cropShape")}
        leading={<ActiveShapeIcon size={15} aria-hidden />}
      />

      {cropped ? (
        <ToolbarIconButton
          label="Reset crop"
          disabled={cropLocked}
          onClick={() => patch(resetImageCropPatch(element))}
        >
          <RotateCcw size={16} aria-hidden />
        </ToolbarIconButton>
      ) : null}

      <ToolbarDivider />

      <ToolbarIconButton
        label="Replace image"
        disabled={disabled}
        onClick={() => openMediaDialog("image", "upload", element.id)}
      >
        <RefreshCw size={16} aria-hidden />
      </ToolbarIconButton>

      <ToolbarIconButton
        buttonRef={altRef}
        label="Alt text"
        active={activeMenu === "alt"}
        disabled={disabled}
        onClick={() => setActiveMenu(activeMenu === "alt" ? null : "alt")}
      >
        <Captions size={16} aria-hidden />
      </ToolbarIconButton>

      <ToolbarPopover
        anchorRef={shapeRef}
        open={activeMenu === "cropShape"}
        onClose={() => setActiveMenu(null)}
        label="Crop shape"
        className="w-44 p-1.5"
      >
        {CROP_SHAPE_OPTIONS.map(({ value, label, icon: Icon }) => (
          <PopoverMenuItem
            key={value}
            icon={<Icon size={15} aria-hidden />}
            label={label}
            active={activeShape === value}
            onClick={() => {
              patch(applyImageCropShapePatch(element, value));
              setActiveMenu(null);
            }}
          />
        ))}
      </ToolbarPopover>

      <ToolbarPopover
        anchorRef={altRef}
        open={activeMenu === "alt"}
        onClose={() => setActiveMenu(null)}
        label="Alt text"
        className="w-60"
      >
        <PopoverSection>Alt text</PopoverSection>
        <DraftInput
          value={element.data.alt}
          disabled={disabled}
          placeholder="Describe the image"
          live
          onCommit={(alt, live) => patch({ data: { alt } }, live)}
        />
      </ToolbarPopover>
    </>
  );
}

function MediaControls({
  element,
  disabled,
  activeMenu,
  setActiveMenu,
  patch,
}: {
  element: AudioElement | VideoElement;
  disabled: boolean;
  activeMenu: string | null;
  setActiveMenu: (menu: string | null) => void;
  patch: (patch: ElementPatch, live?: boolean) => void;
}) {
  const infoRef = useRef<HTMLButtonElement | null>(null);
  const openMediaDialog = useUiStore((s) => s.openMediaDialog);

  return (
    <>
      <ToolbarDropdownButton
        buttonRef={infoRef}
        label="Title & info"
        open={activeMenu === "mediaInfo"}
        disabled={disabled}
        onClick={() => setActiveMenu(activeMenu === "mediaInfo" ? null : "mediaInfo")}
        leading={<Type size={15} aria-hidden />}
        className="max-w-44"
      >
        <span className="truncate">{element.data.title.trim() || "Title"}</span>
      </ToolbarDropdownButton>

      <ToolbarIconButton
        label={element.kind === "audio" ? "Replace audio" : "Replace video"}
        disabled={disabled}
        onClick={() => openMediaDialog(element.kind, "upload", element.id)}
      >
        <RefreshCw size={16} aria-hidden />
      </ToolbarIconButton>

      <ToolbarPopover
        anchorRef={infoRef}
        open={activeMenu === "mediaInfo"}
        onClose={() => setActiveMenu(null)}
        label="Media details"
        className="w-60"
      >
        <PopoverSection>Title</PopoverSection>
        <DraftInput
          value={element.data.title}
          disabled={disabled}
          placeholder="Clip title"
          live
          onCommit={(title, live) => patch({ data: { title } }, live)}
        />
        <div className="mt-3">
          <Field label="Duration">
            <Input readOnly value={formatDuration(element.data.durationMs)} />
          </Field>
        </div>
      </ToolbarPopover>
    </>
  );
}

function WidgetControls({
  element,
  disabled,
  controlDisabled,
  canControl,
  activeMenu,
  setActiveMenu,
  patch,
}: {
  element: WidgetElement;
  disabled: boolean;
  controlDisabled: boolean;
  canControl: boolean;
  activeMenu: string | null;
  setActiveMenu: (menu: string | null) => void;
  patch: (patch: ElementPatch, live?: boolean) => void;
}) {
  const editRef = useRef<HTMLButtonElement | null>(null);
  const controlsRef = useRef<HTMLButtonElement | null>(null);
  const colorsRef = useRef<HTMLButtonElement | null>(null);
  const { pending, run } = useWidgetControl(element.id);
  const specs = controlSpecs(element);
  const meta = WIDGET_KIND_META[element.kind];
  const KindIcon = meta.icon;

  if (!canControl) {
    return (
      <span className="flex items-center gap-1.5 px-2 text-[12px] text-ink-muted">
        <KindIcon size={14} aria-hidden />
        <span>{meta.label}</span>
      </span>
    );
  }

  return (
    <>
      <ToolbarDropdownButton
        buttonRef={editRef}
        label={`Edit ${meta.label.toLowerCase()}`}
        open={activeMenu === "widgetEdit"}
        disabled={disabled && controlDisabled}
        onClick={() => setActiveMenu(activeMenu === "widgetEdit" ? null : "widgetEdit")}
        leading={<Pencil size={15} aria-hidden />}
      >
        <span>Edit</span>
      </ToolbarDropdownButton>

      {element.kind === "flashcards" ? (
        <ToolbarSwatchButton
          buttonRef={colorsRef}
          label="Card colours"
          color={element.data.frontColor ?? FLASHCARD_FRONT_COLOR}
          open={activeMenu === "flashcardColors"}
          disabled={controlDisabled}
          onClick={() => setActiveMenu(activeMenu === "flashcardColors" ? null : "flashcardColors")}
        />
      ) : null}

      {specs.length > 0 ? (
        <ToolbarDropdownButton
          buttonRef={controlsRef}
          label="Widget controls"
          open={activeMenu === "widgetControls"}
          disabled={controlDisabled}
          onClick={() => setActiveMenu(activeMenu === "widgetControls" ? null : "widgetControls")}
          leading={<Play size={14} aria-hidden />}
        >
          <span>Controls</span>
        </ToolbarDropdownButton>
      ) : null}

      <ToolbarPopover
        anchorRef={editRef}
        open={activeMenu === "widgetEdit"}
        onClose={() => setActiveMenu(null)}
        label={`Edit ${meta.label}`}
        className="w-[320px]"
      >
        <WidgetEditorContent
          element={element}
          disabled={disabled}
          controlDisabled={controlDisabled}
          patch={patch}
        />
      </ToolbarPopover>

      {element.kind === "flashcards" ? (
        <ToolbarPopover
          anchorRef={colorsRef}
          open={activeMenu === "flashcardColors"}
          onClose={() => setActiveMenu(null)}
          label="Flashcard colours"
          className="w-56"
        >
          <PopoverSection>Front colour</PopoverSection>
          <ColorPalettePanel
            label="Front colour"
            colors={FLASHCARD_COLORS}
            value={element.data.frontColor ?? FLASHCARD_FRONT_COLOR}
            disabled={controlDisabled}
            onChange={(frontColor, commit) => patch({ data: { frontColor } }, !commit)}
          />
          <PopoverSection>Back colour</PopoverSection>
          <ColorPalettePanel
            label="Back colour"
            colors={FLASHCARD_COLORS}
            value={element.data.backColor ?? FLASHCARD_BACK_COLOR}
            disabled={controlDisabled}
            onChange={(backColor, commit) => patch({ data: { backColor } }, !commit)}
          />
        </ToolbarPopover>
      ) : null}

      <ToolbarPopover
        anchorRef={controlsRef}
        open={activeMenu === "widgetControls"}
        onClose={() => setActiveMenu(null)}
        label="Widget controls"
        className="w-48 p-1.5"
      >
        {specs.map((control) => {
          const Icon = control.icon;
          return (
            <PopoverMenuItem
              key={control.action.type}
              icon={<Icon size={15} aria-hidden />}
              label={control.label}
              disabled={controlDisabled || control.disabled || pending !== null}
              onClick={() => run(control.action)}
            />
          );
        })}
      </ToolbarPopover>
    </>
  );
}

// ---------- Common Lock & More Submenus ----------

function LockVisibilityMenu({
  sharedVisibility,
  pinned,
  groupId,
  online,
  blockedForMe,
  canLock,
  locked,
  anyPinned,
  single,
  activeMenu,
  setActiveMenu,
  preserveFocus,
  onSetVisibility,
  onTogglePin,
}: {
  sharedVisibility: ElementVisibility | null;
  pinned: boolean;
  groupId: string | null;
  online: boolean;
  blockedForMe: boolean;
  canLock: boolean;
  locked: boolean;
  anyPinned: boolean;
  single: boolean;
  activeMenu: string | null;
  setActiveMenu: (menu: string | null) => void;
  preserveFocus: boolean;
  onSetVisibility: (next: ElementVisibility) => void;
  onTogglePin: (next: boolean) => void;
}) {
  const lockRef = useRef<HTMLButtonElement | null>(null);

  if (!canLock) {
    if (!locked && !anyPinned) return null;
    const reason = locked
      ? single
        ? "Locked by teacher"
        : "Group locked by teacher"
      : groupId !== null
        ? "Group position locked by teacher"
        : "Position locked by teacher";
    return (
      <span
        title={reason}
        aria-label={reason}
        className="inline-flex h-8 w-8 items-center justify-center rounded-sm bg-warn-soft text-warn"
      >
        <Lock size={15} aria-hidden />
      </span>
    );
  }

  const isRestricted = pinned || (sharedVisibility !== null && sharedVisibility !== "everyone") || sharedVisibility === null;
  const Icon =
    sharedVisibility === "locked"
      ? Lock
      : sharedVisibility === "teacher"
        ? EyeOff
        : pinned
          ? Lock
          : LockOpen;

  return (
    <>
      <ToolbarIconButton
        buttonRef={lockRef}
        label="Lock & visibility"
        active={activeMenu === "lock" || isRestricted}
        disabled={!online}
        preserveFocus={preserveFocus}
        onClick={() => setActiveMenu(activeMenu === "lock" ? null : "lock")}
      >
        <Icon size={16} aria-hidden />
      </ToolbarIconButton>

      <ToolbarPopover
        anchorRef={lockRef}
        open={activeMenu === "lock"}
        onClose={() => setActiveMenu(null)}
        label="Lock and visibility"
        preserveFocus={preserveFocus}
        className="w-64"
      >
        <Segmented
          label="Visibility"
          value={sharedVisibility}
          options={VISIBILITY_OPTIONS}
          disabled={!online}
          onChange={onSetVisibility}
        />
        <p className="mt-1.5 text-[11px] text-ink-faint">
          {sharedVisibility === "everyone"
            ? groupId !== null
              ? "Every element in the group is visible to everyone."
              : "Visible and interactive for everyone."
            : sharedVisibility === "teacher"
              ? groupId !== null
                ? "Group is hidden from students."
                : "Hidden from students. Teachers can view and edit."
              : sharedVisibility === "locked"
                ? groupId !== null
                  ? "Group is locked and hidden for everyone."
                  : "Locked and hidden for everyone."
                : "Mixed visibility across selected elements."}
        </p>

        <div className="mt-3 border-t border-line pt-2.5">
          <PopoverMenuItem
            icon={pinned ? <PinOff size={15} aria-hidden /> : <Pin size={15} aria-hidden />}
            label={
              groupId !== null
                ? pinned
                  ? "Unlock group position"
                  : "Lock group position"
                : pinned
                  ? "Unlock position"
                  : "Lock position"
            }
            active={pinned}
            disabled={!online || blockedForMe}
            onClick={() => onTogglePin(!pinned)}
          />
        </div>
      </ToolbarPopover>
    </>
  );
}

// ---------- Main SelectionToolbar ----------

export function SelectionToolbar({ surfaceSize }: { surfaceSize: { w: number; h: number } }) {
  const selected = useBoardStore(selectSelectedElements);
  const elements = useBoardStore((s) => s.elements);
  const editingId = useBoardStore((s) => s.editingId);
  const focusedId = useBoardStore((s) => s.focusedId);
  const role = useBoardStore((s) => s.role);
  const connection = useBoardStore((s) => s.connection);
  const patchElement = useBoardStore((s) => s.patchElement);
  const deleteSelected = useBoardStore((s) => s.deleteSelected);
  const duplicateSelected = useBoardStore((s) => s.duplicateSelected);
  const bringToFront = useBoardStore((s) => s.bringToFront);
  const sendToBack = useBoardStore((s) => s.sendToBack);
  const groupSelected = useBoardStore((s) => s.groupSelected);
  const ungroupSelected = useBoardStore((s) => s.ungroupSelected);
  const exitFocus = useBoardStore((s) => s.exitFocus);

  const dragging = useGestureStore((s) => s.rects !== null);
  const tx = useViewportStore((s) => s.tx);
  const ty = useViewportStore((s) => s.ty);
  const k = useViewportStore((s) => s.k);

  const textController = useTextEditorBridge((s) => s.controller);
  const imageCropController = useImageCropBridge((s) => s.controller);

  const barRef = useRef<HTMLDivElement | null>(null);
  const moreRef = useRef<HTMLButtonElement | null>(null);
  const [barSize, setBarSize] = useState({ w: 320, h: 44 });
  const [activeMenu, setActiveMenu] = useState<string | null>(null);

  const selectionKey = selected.map((el) => el.id).join(",");
  useEffect(() => {
    setActiveMenu(null);
  }, [selectionKey]);

  const effectiveSurface = surfaceSize.w > 0 && surfaceSize.h > 0 ? surfaceSize : viewportSize();

  useLayoutEffect(() => {
    const el = barRef.current;
    if (!el) return;
    const measure = () => {
      const w = el.offsetWidth;
      const h = el.offsetHeight;
      if (w > 0 && h > 0) {
        setBarSize((prev) => (prev.w === w && prev.h === h ? prev : { w, h }));
      }
    };
    measure();
    const ro = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(measure);
    ro?.observe(el);
    return () => ro?.disconnect();
  }, [selectionKey, editingId, activeMenu]);

  if (selected.length === 0 || dragging) return null;

  const online = connection === "online";
  const element = selected[0];
  if (!element) return null;
  const single = selected.length === 1;
  const focused = focusedId !== null && single && focusedId === element.id;
  const groupId = selectionGroupId(selected) ?? (single && element.groupId !== undefined ? element.groupId : null);
  const canLock = can(role, "element:lock");

  const lockTargets =
    groupId === null
      ? selected
      : Object.values(elements).filter((item) => item.groupId === groupId);
  const visibilities = lockTargets.map((item) => elementVisibility(item));
  const sharedVisibility: ElementVisibility | null =
    visibilities.length > 0 && visibilities.every((v) => v === visibilities[0]) ? visibilities[0]! : null;
  const locked = lockTargets.length > 0 && lockTargets.every((item) => isElementLocked(item));
  const anyLockedForAll = lockTargets.some((item) => isElementLockedForAll(item));
  const allLockedForAll = lockTargets.length > 0 && lockTargets.every((item) => isElementLockedForAll(item));
  const pinned = lockTargets.length > 0 && lockTargets.every((item) => isElementPinned(item));
  const anyPinned = lockTargets.some((item) => isElementPinned(item));
  const blockedForMe = (locked && !canLock) || anyLockedForAll;

  const editable = can(role, "element:update") && online && !blockedForMe;
  const canDelete = can(role, "element:delete") && online && !blockedForMe && !anyPinned;
  const canCreate = can(role, "element:create") && online && !blockedForMe;
  const canControl = can(role, "widget:control");
  const controlDisabled = !(canControl && online) || blockedForMe;

  const setSelectionVisibility = (next: ElementVisibility) => {
    useBoardStore.getState().withHistoryBatch(() => {
      for (const item of lockTargets) patchElement(item.id, visibilityPatch(next));
    });
  };
  const pinSelection = (next: boolean) => {
    useBoardStore.getState().withHistoryBatch(() => {
      for (const item of lockTargets) patchElement(item.id, pinPatch(next));
    });
  };

  // Dedicated image crop toolbar when cropping is active.
  const activeImageCrop =
    single && editingId === element.id && imageCropController?.elementId === element.id ? imageCropController : null;

  const worldRect = activeImageCrop ? activeImageCrop.cropRect : selectionWorldBounds(selected);
  if (!worldRect) return null;

  const hasTeacherBadge = canLock && selected.some((el) => elementVisibility(el) === "teacher");
  const placement = placeSelectionToolbar({
    worldRect,
    viewport: { tx, ty, k },
    surfaceSize: effectiveSurface,
    toolbarSize: barSize,
    gapAbove: hasTeacherBadge ? 38 : 14,
    gapBelow: 14,
    margin: 10,
  });

  if (activeImageCrop) {
    if (activeImageCrop.dragging) return null;
    return (
      <div
        ref={barRef}
        role="toolbar"
        aria-label="Image crop"
        data-selection-toolbar="true"
        onPointerDown={(event) => event.stopPropagation()}
        onDoubleClick={(event) => event.stopPropagation()}
        style={{ left: placement.left, top: placement.top }}
        className="pointer-events-auto absolute z-30 flex max-w-[calc(100%-20px)] items-center gap-0.5 rounded-md border border-line bg-surface px-1.5 py-1 shadow-lg"
      >
        {CROP_SHAPE_OPTIONS.map(({ value, label, icon: Icon }) => (
          <ToolbarIconButton
            key={value}
            label={label}
            active={activeImageCrop.activeShape === value}
            onClick={() => activeImageCrop.onSelectShape(value)}
          >
            <Icon size={16} aria-hidden />
          </ToolbarIconButton>
        ))}
        {activeImageCrop.cropped ? (
          <>
            <ToolbarDivider />
            <ToolbarIconButton label="Reset crop" onClick={activeImageCrop.onReset}>
              <RotateCcw size={16} aria-hidden />
            </ToolbarIconButton>
          </>
        ) : null}
        <ToolbarDivider />
        <button
          type="button"
          title="Done cropping"
          aria-label="Done cropping"
          onClick={activeImageCrop.onDone}
          className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-sm bg-accent-soft px-2.5 text-[13px] font-medium text-accent-ink hover:opacity-90"
        >
          <Check size={15} aria-hidden />
          <span>Done</span>
        </button>
      </div>
    );
  }

  const isEditingText =
    single &&
    editingId === element.id &&
    (element.kind === "text" || element.kind === "sticky" || element.kind === "shape") &&
    textController?.elementId === element.id;

  const patch = (next: ElementPatch, live?: boolean) =>
    patchElement(element.id, next, live ? { live: true } : undefined);

  const lockNode = (
    <LockVisibilityMenu
      sharedVisibility={sharedVisibility}
      pinned={pinned}
      groupId={groupId}
      online={online}
      blockedForMe={blockedForMe}
      canLock={canLock}
      locked={locked}
      anyPinned={anyPinned}
      single={single}
      activeMenu={activeMenu}
      setActiveMenu={setActiveMenu}
      preserveFocus={isEditingText}
      onSetVisibility={setSelectionVisibility}
      onTogglePin={pinSelection}
    />
  );

  return (
    <div
      ref={barRef}
      role="toolbar"
      aria-label="Selection toolbar"
      data-selection-toolbar="true"
      onPointerDown={(event) => event.stopPropagation()}
      onMouseDown={(event) => {
        if (isEditingText) event.preventDefault();
      }}
      onDoubleClick={(event) => event.stopPropagation()}
      style={{ left: placement.left, top: placement.top }}
      className="pointer-events-auto absolute z-30 flex max-w-[calc(100%-20px)] items-center gap-0.5 overflow-x-auto rounded-md border border-line bg-surface px-1.5 py-1 shadow-lg"
    >
      {allLockedForAll ? (
        <>
          <span className="flex items-center gap-1.5 px-2 text-[12px] font-medium text-ink-muted">
            <Lock size={14} aria-hidden />
            <span>Locked for everyone</span>
          </span>
          {lockNode ? (
            <>
              <ToolbarDivider />
              {lockNode}
            </>
          ) : null}
        </>
      ) : !single ? (
        <>
          <span className="px-2 text-[12px] font-medium text-ink-muted whitespace-nowrap">
            {groupId !== null ? `Group · ${selected.length}` : `${selected.length} selected`}
          </span>
          <ToolbarDivider />
          {groupId !== null ? (
            <ToolbarIconButton label="Ungroup" disabled={!editable} onClick={ungroupSelected}>
              <Ungroup size={16} aria-hidden />
            </ToolbarIconButton>
          ) : (
            <ToolbarIconButton label="Group" disabled={!editable} onClick={groupSelected}>
              <Group size={16} aria-hidden />
            </ToolbarIconButton>
          )}
          {lockNode ? (
            <>
              <ToolbarDivider />
              {lockNode}
            </>
          ) : null}
          <ToolbarDivider />
          <ToolbarIconButton
            label="Bring to front"
            disabled={!editable}
            onClick={() => bringToFront(selected.map((item) => item.id))}
          >
            <ArrowUpToLine size={16} aria-hidden />
          </ToolbarIconButton>
          <ToolbarIconButton
            label="Send to back"
            disabled={!editable}
            onClick={() => sendToBack(selected.map((item) => item.id))}
          >
            <ArrowDownToLine size={16} aria-hidden />
          </ToolbarIconButton>
          <ToolbarIconButton label="Duplicate" disabled={!canCreate} onClick={duplicateSelected}>
            <Copy size={16} aria-hidden />
          </ToolbarIconButton>
          <ToolbarIconButton label="Delete" danger disabled={!canDelete} onClick={deleteSelected}>
            <Trash2 size={16} aria-hidden />
          </ToolbarIconButton>
        </>
      ) : (
        <>
          {element.kind === "sticky" ? (
            <StickyControls
              element={element}
              disabled={!editable}
              preserveFocus={isEditingText}
              activeMenu={activeMenu}
              setActiveMenu={setActiveMenu}
              patch={patch}
            />
          ) : element.kind === "text" ? (
            <TextFormattingControls
              element={element}
              disabled={!editable}
              preserveFocus={isEditingText}
              activeMenu={activeMenu}
              setActiveMenu={setActiveMenu}
              patch={patch}
            />
          ) : element.kind === "shape" ? (
            <ShapeControls
              element={element}
              disabled={!editable}
              isEditingText={isEditingText}
              activeMenu={activeMenu}
              setActiveMenu={setActiveMenu}
              patch={patch}
            />
          ) : element.kind === "arrow" ? (
            <StrokeControls
              element={element}
              maxWidth={8}
              disabled={!editable}
              activeMenu={activeMenu}
              setActiveMenu={setActiveMenu}
              patch={patch}
            />
          ) : element.kind === "freehand" ? (
            <StrokeControls
              element={element}
              maxWidth={12}
              disabled={!editable}
              activeMenu={activeMenu}
              setActiveMenu={setActiveMenu}
              patch={patch}
            />
          ) : element.kind === "image" ? (
            <ImageControls
              element={element}
              disabled={!editable}
              activeMenu={activeMenu}
              setActiveMenu={setActiveMenu}
              patch={patch}
            />
          ) : element.kind === "audio" || element.kind === "video" ? (
            <MediaControls
              element={element}
              disabled={!editable}
              activeMenu={activeMenu}
              setActiveMenu={setActiveMenu}
              patch={patch}
            />
          ) : isWidgetElement(element) ? (
            <WidgetControls
              element={element}
              disabled={!editable}
              controlDisabled={controlDisabled}
              canControl={canControl}
              activeMenu={activeMenu}
              setActiveMenu={setActiveMenu}
              patch={patch}
            />
          ) : null}

          {focused || groupId !== null ? (
            <>
              <ToolbarDivider />
              {focused ? (
                <ToolbarIconButton
                  label="Select whole group"
                  preserveFocus={isEditingText}
                  onClick={exitFocus}
                >
                  <Group size={16} aria-hidden />
                </ToolbarIconButton>
              ) : (
                <ToolbarIconButton
                  label="Ungroup"
                  disabled={!editable}
                  preserveFocus={isEditingText}
                  onClick={ungroupSelected}
                >
                  <Ungroup size={16} aria-hidden />
                </ToolbarIconButton>
              )}
            </>
          ) : null}

          {lockNode ? (
            <>
              <ToolbarDivider />
              {lockNode}
            </>
          ) : null}

          <ToolbarDivider />

          <ToolbarIconButton
            buttonRef={moreRef}
            label="More actions"
            active={activeMenu === "more"}
            preserveFocus={isEditingText}
            onClick={() => setActiveMenu(activeMenu === "more" ? null : "more")}
          >
            <MoreHorizontal size={16} aria-hidden />
          </ToolbarIconButton>

          <ToolbarPopover
            anchorRef={moreRef}
            open={activeMenu === "more"}
            onClose={() => setActiveMenu(null)}
            label="More actions"
            preserveFocus={isEditingText}
            className="w-60 p-1.5"
          >
            {!online ? (
              <p className="mb-1.5 rounded-xs bg-warn-soft px-2 py-1 text-[11px] text-warn">
                Reconnecting — editing is disabled.
              </p>
            ) : null}
            <PopoverMenuItem
              icon={<ArrowUpToLine size={15} aria-hidden />}
              label="Bring to front"
              shortcut="⌘⇧]"
              disabled={!editable}
              onClick={() => {
                bringToFront([element.id]);
                setActiveMenu(null);
              }}
            />
            <PopoverMenuItem
              icon={<ArrowDownToLine size={15} aria-hidden />}
              label="Send to back"
              shortcut="⌘⇧["
              disabled={!editable}
              onClick={() => {
                sendToBack([element.id]);
                setActiveMenu(null);
              }}
            />
            <PopoverMenuItem
              icon={<Copy size={15} aria-hidden />}
              label="Duplicate"
              shortcut="⌘D"
              disabled={!canCreate}
              onClick={() => {
                duplicateSelected();
                setActiveMenu(null);
              }}
            />
            <div className="my-1.5 border-t border-line px-1.5 pt-2">
              <PopoverSection>Position & size</PopoverSection>
              {element.kind === "text" ? (
                <>
                  <NumberField
                    label="Width"
                    value={element.w}
                    min={40}
                    max={100000}
                    disabled={!editable || isElementPinned(element)}
                    onCommit={(w, live) => patch({ w }, live)}
                  />
                  <p className="mt-1 text-[11px] text-ink-faint">
                    Set a width to wrap text; height stays automatic.
                  </p>
                </>
              ) : (
                <div className="grid grid-cols-2 gap-2">
                  <NumberField
                    label="X"
                    value={element.x}
                    min={-100000}
                    max={100000}
                    disabled={!editable || isElementPinned(element)}
                    onCommit={(x, live) => patch({ x }, live)}
                  />
                  <NumberField
                    label="Y"
                    value={element.y}
                    min={-100000}
                    max={100000}
                    disabled={!editable || isElementPinned(element)}
                    onCommit={(y, live) => patch({ y }, live)}
                  />
                  <NumberField
                    label="Width"
                    value={element.w}
                    min={1}
                    max={100000}
                    disabled={!editable || isElementPinned(element)}
                    onCommit={(w, live) => patch({ w }, live)}
                  />
                  <NumberField
                    label="Height"
                    value={element.h}
                    min={1}
                    max={100000}
                    disabled={!editable || isElementPinned(element)}
                    onCommit={(h, live) => patch({ h }, live)}
                  />
                </div>
              )}
            </div>
            <div className="mt-1 border-t border-line pt-1">
              <PopoverMenuItem
                icon={<Trash2 size={15} aria-hidden />}
                label="Delete"
                shortcut="Del"
                danger
                disabled={!canDelete}
                onClick={() => {
                  deleteSelected();
                  setActiveMenu(null);
                }}
              />
            </div>
          </ToolbarPopover>
        </>
      )}
    </div>
  );
}
