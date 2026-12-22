import { useEffect, useRef, useState, type CSSProperties } from "react";
import { createPortal } from "react-dom";
import { clsx } from "clsx";
import { Bold, Italic, Strikethrough, Underline } from "lucide-react";
import { TEXT_COLORS } from "@shared/constants";
import { FONT_FAMILIES, fontFamilyStack, type FontFamilyId } from "@shared/fonts";
import type { TextStyle } from "@shared/richtext";
import { AlphaSlider } from "@/components/AlphaSlider";
import { ColorSwatch } from "@/components/ColorSwatch";
import { useColorHistory } from "@/store/colorHistory";

const MARK_BUTTONS: { style: TextStyle; label: string; icon: typeof Bold }[] = [
  { style: "bold", label: "Bold", icon: Bold },
  { style: "italic", label: "Italic", icon: Italic },
  { style: "underline", label: "Underline", icon: Underline },
  { style: "strike", label: "Strikethrough", icon: Strikethrough },
];

export interface TextFormatToolbarProps {
  activeStyles?: Partial<Record<TextStyle, boolean>>;
  color: string;
  onStyle: (style: TextStyle) => void;
  onColor: (color: string, commit: boolean) => void;
  fontFamily?: FontFamilyId;
  onFont?: (family: FontFamilyId) => void;
  className?: string;
  style?: CSSProperties;
}

export function TextFormatToolbar({
  activeStyles,
  color,
  onStyle,
  onColor,
  fontFamily,
  onFont,
  className,
  style,
}: TextFormatToolbarProps) {
  const recent = useColorHistory((s) => s.recent);
  const rememberColor = useColorHistory((s) => s.remember);
  const [palettePos, setPalettePos] = useState<{ left: number; top: number } | null>(null);
  const [paletteColor, setPaletteColor] = useState(color);
  const paletteRef = useRef<HTMLDivElement | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const [fontPos, setFontPos] = useState<{ left: number; top: number } | null>(null);
  const fontMenuRef = useRef<HTMLDivElement | null>(null);
  const fontTriggerRef = useRef<HTMLButtonElement | null>(null);
  const activeFamily = fontFamily ?? "sans";

  useEffect(() => {
    setPaletteColor(color);
  }, [color]);

  useEffect(() => {
    if (palettePos === null) return;
    const onDown = (event: PointerEvent) => {
      const target = event.target as Node | null;
      if (paletteRef.current && target && paletteRef.current.contains(target)) return;
      if (triggerRef.current && target && triggerRef.current.contains(target)) return;
      setPalettePos(null);
    };
    window.addEventListener("pointerdown", onDown, true);
    return () => window.removeEventListener("pointerdown", onDown, true);
  }, [palettePos]);

  useEffect(() => {
    if (fontPos === null) return;
    const onDown = (event: PointerEvent) => {
      const target = event.target as Node | null;
      if (fontMenuRef.current && target && fontMenuRef.current.contains(target)) return;
      if (fontTriggerRef.current && target && fontTriggerRef.current.contains(target)) return;
      setFontPos(null);
    };
    window.addEventListener("pointerdown", onDown, true);
    return () => window.removeEventListener("pointerdown", onDown, true);
  }, [fontPos]);

  const applyColor = (nextColor: string, closePalette = true) => {
    onColor(nextColor, closePalette);
    setPaletteColor(nextColor);
    if (closePalette) {
      rememberColor(nextColor);
      setPalettePos(null);
    }
  };

  const togglePalette = () => {
    if (palettePos !== null) {
      setPalettePos(null);
      return;
    }
    const rect = triggerRef.current?.getBoundingClientRect();
    if (!rect) return;
    setFontPos(null);
    setPalettePos({ left: rect.left, top: rect.bottom + 4 });
  };

  const toggleFontMenu = () => {
    if (fontPos !== null) {
      setFontPos(null);
      return;
    }
    const rect = fontTriggerRef.current?.getBoundingClientRect();
    if (!rect) return;
    setPalettePos(null);
    setFontPos({ left: rect.left, top: rect.bottom + 4 });
  };

  const chooseFont = (family: FontFamilyId) => {
    onFont?.(family);
    setFontPos(null);
  };

  return (
    <>
      <div
        className={clsx(
          "flex items-center gap-0.5 rounded-sm border border-line bg-surface p-0.5 shadow-md",
          className,
        )}
        style={style}
        role="toolbar"
        aria-label="Text formatting"
        onPointerDown={(event) => event.stopPropagation()}
        onDoubleClick={(event) => event.stopPropagation()}
      >
        {onFont ? (
          <>
            <button
              ref={fontTriggerRef}
              type="button"
              title="Font"
              aria-label="Font"
              aria-expanded={fontPos !== null}
              onMouseDown={(event) => event.preventDefault()}
              onClick={toggleFontMenu}
              className="inline-flex h-6 min-w-14 cursor-pointer items-center justify-center rounded-xs px-1.5 text-[11px] text-ink-soft hover:bg-surface-muted hover:text-ink"
              style={{ fontFamily: fontFamilyStack(activeFamily) }}
            >
              {FONT_FAMILIES.find((family) => family.id === activeFamily)?.label ?? "Inter"}
            </button>
            <span className="mx-0.5 h-4 w-px bg-line" aria-hidden />
          </>
        ) : null}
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
              <Icon size={13} aria-hidden />
            </button>
          );
        })}
        <span className="mx-0.5 h-4 w-px bg-line" aria-hidden />
        <button
          ref={triggerRef}
          type="button"
          title="Text colour"
          aria-label="Text colour"
          aria-expanded={palettePos !== null}
          onMouseDown={(event) => event.preventDefault()}
          onClick={togglePalette}
          className="inline-flex h-6 w-6 cursor-pointer items-center justify-center rounded-xs text-ink-soft hover:bg-surface-muted hover:text-ink"
        >
          <span className="flex h-4 w-4 items-center justify-center rounded-xs border border-line text-[11px] font-bold">
            A
          </span>
        </button>
      </div>
      {fontPos !== null
        ? createPortal(
            <div
              ref={fontMenuRef}
              className="fixed z-[60] w-44 rounded-sm border border-line bg-surface p-1 shadow-md"
              style={{ left: fontPos.left, top: fontPos.top }}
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
      {palettePos !== null
        ? createPortal(
            <div
              ref={paletteRef}
              className="fixed z-[60] w-44 rounded-sm border border-line bg-surface p-2 shadow-md"
              style={{ left: palettePos.left, top: palettePos.top }}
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
    </>
  );
}
