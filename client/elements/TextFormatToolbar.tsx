import { useEffect, useRef, useState, type CSSProperties } from "react";
import { createPortal } from "react-dom";
import { clsx } from "clsx";
import { Bold, Italic, Strikethrough, Underline } from "lucide-react";
import { TEXT_COLORS } from "@shared/constants";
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
  className?: string;
  style?: CSSProperties;
}

export function TextFormatToolbar({
  activeStyles,
  color,
  onStyle,
  onColor,
  className,
  style,
}: TextFormatToolbarProps) {
  const recent = useColorHistory((s) => s.recent);
  const rememberColor = useColorHistory((s) => s.remember);
  const [palettePos, setPalettePos] = useState<{ left: number; top: number } | null>(null);
  const [paletteColor, setPaletteColor] = useState(color);
  const paletteRef = useRef<HTMLDivElement | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);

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
    setPalettePos({ left: rect.left, top: rect.bottom + 4 });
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
