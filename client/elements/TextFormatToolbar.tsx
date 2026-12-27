import { useEffect, useRef, useState, type CSSProperties } from "react";
import { createPortal } from "react-dom";
import { clsx } from "clsx";
import {
  AlignCenter,
  AlignLeft,
  AlignRight,
  ArrowUpDown,
  Italic,
  List,
  ListOrdered,
  Minus,
  Plus,
  Strikethrough,
  Underline,
} from "lucide-react";
import { TEXT_COLORS } from "@shared/constants";
import { FONT_FAMILIES, fontFamilyStack, type FontFamilyId } from "@shared/fonts";
import type { TextListType, TextStyle } from "@shared/richtext";
import { AlphaSlider } from "@/components/AlphaSlider";
import { ColorSwatch } from "@/components/ColorSwatch";
import { useColorHistory } from "@/store/colorHistory";

const MARK_BUTTONS: { style: TextStyle; label: string; icon?: typeof Italic }[] = [
  { style: "bold", label: "Bold" },
  { style: "italic", label: "Italic", icon: Italic },
  { style: "underline", label: "Underline", icon: Underline },
  { style: "strike", label: "Strikethrough", icon: Strikethrough },
];

const FONT_SIZE_PRESETS = [10, 12, 14, 16, 18, 20, 24, 28, 32, 36, 48, 64, 72] as const;
const LINE_HEIGHT_PRESETS = [
  { value: 1, label: "1.0" },
  { value: 1.15, label: "1.15" },
  { value: 1.35, label: "1.35" },
  { value: 1.5, label: "1.5" },
  { value: 2, label: "2.0" },
  { value: 2.5, label: "2.5" },
] as const;

const ALIGN_ITEMS: { value: "left" | "center" | "right"; label: string; icon: typeof AlignLeft }[] = [
  { value: "left", label: "Align left", icon: AlignLeft },
  { value: "center", label: "Align center", icon: AlignCenter },
  { value: "right", label: "Align right", icon: AlignRight },
];

type ToolbarMenu = "font" | "size" | "palette" | "align" | "lineHeight";

export interface TextFormatToolbarProps {
  activeStyles?: Partial<Record<TextStyle, boolean>>;
  activeLists?: { bullet?: boolean; ordered?: boolean };
  color: string;
  onStyle: (style: TextStyle) => void;
  onColor: (color: string, commit: boolean) => void;
  fontFamily?: FontFamilyId;
  onFont?: (family: FontFamilyId) => void;
  fontSize?: number;
  onFontSize?: (fontSize: number) => void;
  align?: "left" | "center" | "right";
  onAlign?: (align: "left" | "center" | "right") => void;
  lineHeight?: number;
  onLineHeight?: (lineHeight: number) => void;
  onList?: (type: TextListType) => void;
  className?: string;
  style?: CSSProperties;
}

export function TextFormatToolbar({
  activeStyles,
  activeLists,
  color,
  onStyle,
  onColor,
  fontFamily,
  onFont,
  fontSize,
  onFontSize,
  align = "left",
  onAlign,
  lineHeight,
  onLineHeight,
  onList,
  className,
  style,
}: TextFormatToolbarProps) {
  const recent = useColorHistory((s) => s.recent);
  const rememberColor = useColorHistory((s) => s.remember);
  const [openMenu, setOpenMenu] = useState<{ kind: ToolbarMenu; left: number; top: number } | null>(null);
  const [paletteColor, setPaletteColor] = useState(color);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const fontTriggerRef = useRef<HTMLButtonElement | null>(null);
  const sizeTriggerRef = useRef<HTMLButtonElement | null>(null);
  const colorTriggerRef = useRef<HTMLButtonElement | null>(null);
  const alignTriggerRef = useRef<HTMLButtonElement | null>(null);
  const lineHeightTriggerRef = useRef<HTMLButtonElement | null>(null);
  const activeFamily = fontFamily ?? "sans";
  const roundedFontSize = fontSize === undefined ? 16 : Math.round(fontSize);
  const currentLineHeight = lineHeight === undefined ? 1.35 : Math.round(lineHeight * 100) / 100;
  const AlignIcon = ALIGN_ITEMS.find((item) => item.value === align)?.icon ?? AlignLeft;

  useEffect(() => {
    setPaletteColor(color);
  }, [color]);

  useEffect(() => {
    if (openMenu === null) return;
    const triggerMap: Record<ToolbarMenu, HTMLButtonElement | null> = {
      font: fontTriggerRef.current,
      size: sizeTriggerRef.current,
      palette: colorTriggerRef.current,
      align: alignTriggerRef.current,
      lineHeight: lineHeightTriggerRef.current,
    };
    const onDown = (event: PointerEvent) => {
      const target = event.target as Node | null;
      if (menuRef.current && target && menuRef.current.contains(target)) return;
      const trigger = triggerMap[openMenu.kind];
      if (trigger && target && trigger.contains(target)) return;
      setOpenMenu(null);
    };
    window.addEventListener("pointerdown", onDown, true);
    return () => window.removeEventListener("pointerdown", onDown, true);
  }, [openMenu]);

  const toggleMenu = (kind: ToolbarMenu, trigger: HTMLButtonElement | null) => {
    if (openMenu?.kind === kind) {
      setOpenMenu(null);
      return;
    }
    const rect = trigger?.getBoundingClientRect();
    if (!rect) return;
    setOpenMenu({ kind, left: rect.left, top: rect.bottom + 4 });
  };

  const applyColor = (nextColor: string, closePalette = true) => {
    onColor(nextColor, closePalette);
    setPaletteColor(nextColor);
    if (closePalette) {
      rememberColor(nextColor);
      setOpenMenu(null);
    }
  };

  const chooseFont = (family: FontFamilyId) => {
    onFont?.(family);
    setOpenMenu(null);
  };

  const chooseSize = (size: number, closeAfter = true) => {
    const clamped = Math.max(1, Math.min(400, Math.round(size)));
    onFontSize?.(clamped);
    if (closeAfter) setOpenMenu(null);
  };

  return (
    <>
      <div
        className={clsx(
          "flex items-center gap-0.5 whitespace-nowrap rounded-sm border border-line bg-surface p-0.5 shadow-md",
          className,
        )}
        style={style}
        role="toolbar"
        aria-label="Text formatting"
        onPointerDown={(event) => event.stopPropagation()}
        onDoubleClick={(event) => event.stopPropagation()}
      >
        {onFont ? (
          <button
            ref={fontTriggerRef}
            type="button"
            title="Font"
            aria-label="Font"
            aria-expanded={openMenu?.kind === "font"}
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => toggleMenu("font", fontTriggerRef.current)}
            className="inline-flex h-6 min-w-14 cursor-pointer items-center justify-center rounded-xs px-1.5 text-[11px] text-ink-soft hover:bg-surface-muted hover:text-ink"
            style={{ fontFamily: fontFamilyStack(activeFamily) }}
          >
            {FONT_FAMILIES.find((family) => family.id === activeFamily)?.label ?? "Inter"}
          </button>
        ) : null}
        {onFontSize ? (
          <button
            ref={sizeTriggerRef}
            type="button"
            title="Font size"
            aria-label="Font size"
            aria-expanded={openMenu?.kind === "size"}
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => toggleMenu("size", sizeTriggerRef.current)}
            className="inline-flex h-6 min-w-8 cursor-pointer items-center justify-center rounded-xs px-1.5 text-[11px] tabular-nums text-ink-soft hover:bg-surface-muted hover:text-ink"
          >
            {roundedFontSize}
          </button>
        ) : null}
        {onFont || onFontSize ? <span className="mx-0.5 h-4 w-px bg-line" aria-hidden /> : null}
        {MARK_BUTTONS.map(({ style: mark, label, icon: Icon }) => {
          const active = activeStyles?.[mark] === true;
          return (
            <button
              key={mark}
              type="button"
              title={label}
              aria-label={label}
              aria-pressed={active}
              // Keep focus and selection in the editable root.
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => onStyle(mark)}
              className={clsx(
                "inline-flex h-6 w-6 cursor-pointer items-center justify-center rounded-xs",
                active
                  ? "bg-accent-soft text-accent-ink"
                  : "text-ink-soft hover:bg-surface-muted hover:text-ink",
              )}
            >
              {Icon ? (
                <Icon size={13} aria-hidden />
              ) : (
                <span
                  className="inline-flex items-center justify-center font-sans text-[13px] font-black leading-none select-none"
                  style={{ fontWeight: 900 }}
                  aria-hidden
                >
                  B
                </span>
              )}
            </button>
          );
        })}
        <button
          ref={colorTriggerRef}
          type="button"
          title="Text colour"
          aria-label="Text colour"
          aria-expanded={openMenu?.kind === "palette"}
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => toggleMenu("palette", colorTriggerRef.current)}
          className="inline-flex h-6 w-6 cursor-pointer items-center justify-center rounded-xs text-ink-soft hover:bg-surface-muted hover:text-ink"
        >
          <span className="flex h-4 w-4 items-center justify-center rounded-xs border border-line text-[11px] font-bold">
            A
          </span>
        </button>
        {onAlign || onLineHeight || onList ? <span className="mx-0.5 h-4 w-px bg-line" aria-hidden /> : null}
        {onAlign ? (
          <button
            ref={alignTriggerRef}
            type="button"
            title="Alignment"
            aria-label="Alignment"
            aria-expanded={openMenu?.kind === "align"}
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => toggleMenu("align", alignTriggerRef.current)}
            className="inline-flex h-6 w-6 cursor-pointer items-center justify-center rounded-xs text-ink-soft hover:bg-surface-muted hover:text-ink"
          >
            <AlignIcon size={13} aria-hidden />
          </button>
        ) : null}
        {onLineHeight ? (
          <button
            ref={lineHeightTriggerRef}
            type="button"
            title="Line spacing"
            aria-label="Line spacing"
            aria-expanded={openMenu?.kind === "lineHeight"}
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => toggleMenu("lineHeight", lineHeightTriggerRef.current)}
            className="inline-flex h-6 w-6 cursor-pointer items-center justify-center rounded-xs text-ink-soft hover:bg-surface-muted hover:text-ink"
          >
            <ArrowUpDown size={13} aria-hidden />
          </button>
        ) : null}
        {onList ? (
          <>
            <button
              type="button"
              title="Bulleted list"
              aria-label="Bulleted list"
              aria-pressed={activeLists?.bullet === true}
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => onList("bullet")}
              className={clsx(
                "inline-flex h-6 w-6 cursor-pointer items-center justify-center rounded-xs",
                activeLists?.bullet
                  ? "bg-accent-soft text-accent-ink"
                  : "text-ink-soft hover:bg-surface-muted hover:text-ink",
              )}
            >
              <List size={13} aria-hidden />
            </button>
            <button
              type="button"
              title="Numbered list"
              aria-label="Numbered list"
              aria-pressed={activeLists?.ordered === true}
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => onList("ordered")}
              className={clsx(
                "inline-flex h-6 w-6 cursor-pointer items-center justify-center rounded-xs",
                activeLists?.ordered
                  ? "bg-accent-soft text-accent-ink"
                  : "text-ink-soft hover:bg-surface-muted hover:text-ink",
              )}
            >
              <ListOrdered size={13} aria-hidden />
            </button>
          </>
        ) : null}
      </div>

      {openMenu?.kind === "font"
        ? createPortal(
            <div
              ref={menuRef}
              className="fixed z-[60] w-44 rounded-sm border border-line bg-surface p-1 shadow-md"
              style={{ left: openMenu.left, top: openMenu.top }}
              onPointerDown={(event) => event.stopPropagation()}
              onMouseDown={(event) => event.preventDefault()}
            >
              {FONT_FAMILIES.map((family) => (
                <button
                  key={family.id}
                  type="button"
                  aria-pressed={activeFamily === family.id}
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={() => chooseFont(family.id)}
                  className={clsx(
                    "flex w-full cursor-pointer items-center rounded-xs px-2 py-1 text-left text-[13px]",
                    activeFamily === family.id
                      ? "bg-accent-soft text-accent-ink"
                      : "text-ink-soft hover:bg-surface-muted",
                  )}
                  style={{ fontFamily: family.stack }}
                >
                  {family.label}
                </button>
              ))}
            </div>,
            document.body,
          )
        : null}

      {openMenu?.kind === "size"
        ? createPortal(
            <div
              ref={menuRef}
              className="fixed z-[60] w-28 rounded-sm border border-line bg-surface p-1 shadow-md"
              style={{ left: openMenu.left, top: openMenu.top }}
              onPointerDown={(event) => event.stopPropagation()}
              onMouseDown={(event) => event.preventDefault()}
            >
              <div className="mb-1 flex items-center justify-between gap-1 border-b border-line pb-1">
                <button
                  type="button"
                  aria-label="Decrease font size"
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={() => chooseSize(roundedFontSize - 2, false)}
                  className="inline-flex h-6 w-6 cursor-pointer items-center justify-center rounded-xs text-ink-soft hover:bg-surface-muted"
                >
                  <Minus size={12} />
                </button>
                <span className="text-[12px] font-medium tabular-nums text-ink">{roundedFontSize}</span>
                <button
                  type="button"
                  aria-label="Increase font size"
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={() => chooseSize(roundedFontSize + 2, false)}
                  className="inline-flex h-6 w-6 cursor-pointer items-center justify-center rounded-xs text-ink-soft hover:bg-surface-muted"
                >
                  <Plus size={12} />
                </button>
              </div>
              <div className="max-h-48 overflow-y-auto">
                {FONT_SIZE_PRESETS.map((size) => (
                  <button
                    key={size}
                    type="button"
                    aria-pressed={roundedFontSize === size}
                    onMouseDown={(event) => event.preventDefault()}
                    onClick={() => chooseSize(size)}
                    className={clsx(
                      "flex w-full cursor-pointer items-center rounded-xs px-2 py-1 text-left text-[12px] tabular-nums",
                      roundedFontSize === size
                        ? "bg-accent-soft text-accent-ink"
                        : "text-ink-soft hover:bg-surface-muted",
                    )}
                  >
                    {size}
                  </button>
                ))}
              </div>
            </div>,
            document.body,
          )
        : null}

      {openMenu?.kind === "palette"
        ? createPortal(
            <div
              ref={menuRef}
              className="fixed z-[60] w-44 rounded-sm border border-line bg-surface p-2 shadow-md"
              style={{ left: openMenu.left, top: openMenu.top }}
              onPointerDown={(event) => event.stopPropagation()}
              onMouseDown={(event) => event.preventDefault()}
            >
              <p className="mb-1 text-[10px] font-semibold uppercase tracking-wide text-ink-muted">Recent</p>
              <div className="mb-2 flex flex-wrap gap-1">
                {recent.length === 0 ? (
                  <span className="text-[11px] text-ink-faint">No recent colours</span>
                ) : (
                  recent.map((swatch) => (
                    <button
                      key={swatch}
                      type="button"
                      title={swatch}
                      aria-label={`Recent colour ${swatch}`}
                      onMouseDown={(event) => event.preventDefault()}
                      onClick={() => applyColor(swatch)}
                      className="h-5 w-5 cursor-pointer overflow-hidden rounded-xs border border-line"
                    >
                      <ColorSwatch color={swatch} className="h-full w-full" />
                    </button>
                  ))
                )}
              </div>
              <p className="mb-1 text-[10px] font-semibold uppercase tracking-wide text-ink-muted">Palette</p>
              <div className="mb-2 flex flex-wrap gap-1">
                {TEXT_COLORS.map((swatch) => (
                  <button
                    key={swatch}
                    type="button"
                    title={swatch}
                    aria-label={`Text colour ${swatch}`}
                    onMouseDown={(event) => event.preventDefault()}
                    onClick={() => applyColor(swatch)}
                    className="h-5 w-5 cursor-pointer rounded-xs border border-line"
                    style={{ backgroundColor: swatch }}
                  />
                ))}
              </div>
              <AlphaSlider
                label="Opacity"
                color={paletteColor}
                onChange={(next) => applyColor(next, false)}
                onCommit={(next) => {
                  rememberColor(next);
                  setPaletteColor(next);
                  onColor(next, true);
                }}
              />
            </div>,
            document.body,
          )
        : null}

      {openMenu?.kind === "align"
        ? createPortal(
            <div
              ref={menuRef}
              className="fixed z-[60] w-36 rounded-sm border border-line bg-surface p-1 shadow-md"
              style={{ left: openMenu.left, top: openMenu.top }}
              onPointerDown={(event) => event.stopPropagation()}
              onMouseDown={(event) => event.preventDefault()}
            >
              {ALIGN_ITEMS.map(({ value, label, icon: Icon }) => (
                <button
                  key={value}
                  type="button"
                  aria-pressed={align === value}
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={() => {
                    onAlign?.(value);
                    setOpenMenu(null);
                  }}
                  className={clsx(
                    "flex w-full cursor-pointer items-center gap-2 rounded-xs px-2 py-1 text-left text-[12px]",
                    align === value
                      ? "bg-accent-soft text-accent-ink"
                      : "text-ink-soft hover:bg-surface-muted",
                  )}
                >
                  <Icon size={13} aria-hidden />
                  <span>{label}</span>
                </button>
              ))}
            </div>,
            document.body,
          )
        : null}

      {openMenu?.kind === "lineHeight"
        ? createPortal(
            <div
              ref={menuRef}
              className="fixed z-[60] w-28 rounded-sm border border-line bg-surface p-1 shadow-md"
              style={{ left: openMenu.left, top: openMenu.top }}
              onPointerDown={(event) => event.stopPropagation()}
              onMouseDown={(event) => event.preventDefault()}
            >
              <p className="px-2 py-1 text-[10px] font-semibold uppercase tracking-wide text-ink-muted">
                Line spacing
              </p>
              {LINE_HEIGHT_PRESETS.map((preset) => (
                <button
                  key={preset.value}
                  type="button"
                  aria-pressed={Math.abs(currentLineHeight - preset.value) < 0.02}
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={() => {
                    onLineHeight?.(preset.value);
                    setOpenMenu(null);
                  }}
                  className={clsx(
                    "flex w-full cursor-pointer items-center rounded-xs px-2 py-1 text-left text-[12px] tabular-nums",
                    Math.abs(currentLineHeight - preset.value) < 0.02
                      ? "bg-accent-soft text-accent-ink"
                      : "text-ink-soft hover:bg-surface-muted",
                  )}
                >
                  {preset.label}
                </button>
              ))}
            </div>,
            document.body,
          )
        : null}
    </>
  );
}
