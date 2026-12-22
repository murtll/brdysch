import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Bold, Italic, Strikethrough, Underline } from "lucide-react";
import { AlphaSlider } from "@/components/AlphaSlider";
import { cssColor } from "@shared/color";
import { STICKY_COLORS, TEXT_COLORS } from "@shared/constants";
import { fontFamilyStack, FONT_FAMILIES, type FontFamilyId } from "@shared/fonts";
import { parseRuns, readRichText, type RichTextValue, type TextStyle } from "@shared/richtext";
import { isElementLocked } from "@shared/elements";
import { can } from "@shared/permissions";
import type { StickyElement, TextElement } from "@shared/types";
import { useBoardStore } from "@/store/boardStore";
import { ColorSwatch } from "@/components/ColorSwatch";
import { useColorHistory } from "@/store/colorHistory";

const LIVE_PATCH_MS = 120;

const MARK_BUTTONS: { style: TextStyle; label: string; icon: typeof Bold }[] = [
  { style: "bold", label: "Bold", icon: Bold },
  { style: "italic", label: "Italic", icon: Italic },
  { style: "underline", label: "Underline", icon: Underline },
  { style: "strike", label: "Strikethrough", icon: Strikethrough },
];

/** Reads the element's text + marks into a plain-text root of inline-connected <span> runs. */
function runsToChildren(value: RichTextValue): ReactNode[] {
  return parseRuns(value.text, value.marks).map((run, index) => {
    const style: CSSProperties = {
      fontWeight: run.bold ? 700 : undefined,
      fontStyle: run.italic ? "italic" : undefined,
      textDecoration: [run.underline ? "underline" : "", run.strike ? "line-through" : ""]
        .filter((part) => part.length > 0)
        .join(" ") || undefined,
      color: run.color ?? undefined,
    };
    return (
      <span key={index} data-run style={style}>
        {run.text}
      </span>
    );
  });
}

/** DOM walking for the contentEditable root: returns text + marks computed from tags/styles. */
function readDom(root: HTMLElement): RichTextValue {
  const text = root.textContent ?? "";
  const baseColor = window.getComputedStyle(root).color;
  const marks: RichTextValue["marks"] = [];
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  let offset = 0;
  let node = walker.nextNode();
  while (node !== null) {
    const parent = node.parentElement;
    const value = node.nodeValue ?? "";
    if (parent && parent !== root && value.length > 0) {
      const style = window.getComputedStyle(parent);
      const bold = style.fontWeight === "bold" || Number(style.fontWeight) >= 600;
      const italic = style.fontStyle === "italic" || parent.closest("i, em") !== null;
      const underline =
        style.textDecorationLine.includes("underline") || parent.closest("u") !== null;
      const strike =
        style.textDecorationLine.includes("line-through") || parent.closest("s, strike, del") !== null;
      const color = style.color && style.color !== baseColor ? rgbToHex(style.color) : null;
      if (bold || italic || underline || strike || color) {
        const mark: RichTextValue["marks"][number] = { start: offset, end: offset + value.length };
        if (bold) mark.bold = true;
        if (italic) mark.italic = true;
        if (underline) mark.underline = true;
        if (strike) mark.strike = true;
        if (color) mark.color = color;
        marks.push(mark);
      }
    }
    offset += value.length;
    node = walker.nextNode();
  }
  return { text, marks };
}

/** `rgb()`/`rgba()` from getComputedStyle → hex; a non-opaque alpha is kept as #rrggbbaa. */
function rgbToHex(value: string): string | null {
  const match = value.match(/^rgba?\((\d+),\s*(\d+),\s*(\d+)(?:,\s*([\d.]+))?\)/);
  if (!match) return null;
  const hex = (part: string | undefined): string =>
    Math.max(0, Math.min(255, Number(part ?? 0))).toString(16).padStart(2, "0");
  const alphaRaw = match[4] === undefined ? 1 : Number(match[4]);
  const alpha = Number.isFinite(alphaRaw) ? Math.max(0, Math.min(1, alphaRaw)) : 1;
  const rgb = `#${hex(match[1])}${hex(match[2])}${hex(match[3])}`;
  if (alpha >= 1) return rgb;
  return `${rgb}${Math.round(alpha * 255).toString(16).padStart(2, "0")}`;
}

export function TextEditor({ element }: { element: StickyElement | TextElement }) {
  const initial = readRichText(element.data);
  // Built once: re-renders (e.g. opening the palette) must not overwrite the DOM the user edited.
  const initialChildren = useRef(runsToChildren(initial)).current;
  const rootRef = useRef<HTMLDivElement | null>(null);
  const valueRef = useRef<RichTextValue>(initial);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingRef = useRef(false);
  const closingRef = useRef(false);
  const recent = useColorHistory((s) => s.recent);
  const rememberColor = useColorHistory((s) => s.remember);
  const [palettePos, setPalettePos] = useState<{ left: number; top: number } | null>(null);
  const [paletteColor, setPaletteColor] = useState("#111827");
  const paletteRef = useRef<HTMLDivElement | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const [fontPos, setFontPos] = useState<{ left: number; top: number } | null>(null);
  const fontMenuRef = useRef<HTMLDivElement | null>(null);
  const fontTriggerRef = useRef<HTMLButtonElement | null>(null);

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

  const editorStore = () => useBoardStore.getState();
  const canEdit = () => {
    const store = editorStore();
    const current = store.elements[element.id];
    if (!current || isElementLocked(current) && !can(store.role, "element:lock")) return false;
    return store.connection === "online" && store.role !== null;
  };

  const flushLive = (value: RichTextValue) => {
    if (!pendingRef.current) return;
    pendingRef.current = false;
    if (timerRef.current !== null) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    if (!canEdit()) return;
    editorStore().patchElement(element.id, { data: { text: value.text, marks: value.marks } }, { live: true });
  };

  const syncLive = (value: RichTextValue) => {
    pendingRef.current = true;
    if (timerRef.current !== null) return;
    timerRef.current = setTimeout(() => {
      timerRef.current = null;
      flushLive(valueRef.current);
    }, LIVE_PATCH_MS);
  };

  const readRoot = (): RichTextValue => {
    const root = rootRef.current;
    return root ? readDom(root) : valueRef.current;
  };

  const commitChange = () => {
    const next = readRoot();
    valueRef.current = next;
    syncLive(next);
  };

  const close = () => {
    if (closingRef.current) return;
    closingRef.current = true;
    if (timerRef.current !== null) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    pendingRef.current = false;
    const value = valueRef.current;
    const store = editorStore();
    const current = store.elements[element.id];
    const currentText = current && (current.kind === "sticky" || current.kind === "text") ? current.data.text : null;
    const currentMarks =
      current && (current.kind === "sticky" || current.kind === "text") ? JSON.stringify(current.data.marks ?? []) : null;
    if (element.kind === "sticky" && value.text.trim().length === 0) {
      store.setSelection([element.id]);
      store.deleteSelected();
    } else if (currentText === null || currentText !== value.text || currentMarks !== JSON.stringify(value.marks)) {
      if (canEdit()) store.patchElement(element.id, { data: { text: value.text, marks: value.marks } });
    }
    store.setEditing(null);
  };

  useEffect(() => {
    const node = rootRef.current;
    if (!node) return;
    node.focus();
    const range = document.createRange();
    range.selectNodeContents(node);
    range.collapse(false);
    const selection = window.getSelection();
    selection?.removeAllRanges();
    selection?.addRange(range);
  }, []);

  // Canvas clicks can unmount the editor before blur fires; flush the latest rich text on unmount.
  useEffect(() => {
    return () => {
      if (!closingRef.current && canEdit()) {
        const current = useBoardStore.getState().elements[element.id];
        if (current && (current.kind === "sticky" || current.kind === "text")) {
          const changed =
            current.data.text !== valueRef.current.text ||
            JSON.stringify(current.data.marks ?? []) !== JSON.stringify(valueRef.current.marks);
          if (changed) {
            useBoardStore
              .getState()
              .patchElement(element.id, { data: { text: valueRef.current.text, marks: valueRef.current.marks } }, { live: true });
          }
        }
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [element.id]);

  const exec = (command: string, value?: string) => {
    const root = rootRef.current;
    if (!root) return;
    root.focus();
    document.execCommand(command, false, value);
    commitChange();
  };

  const applyStyle = (style: TextStyle) => {
    // execCommand wraps the selection in b/i/u/strike natively — no marker characters in the text.
    const command = style === "strike" ? "strikeThrough" : style;
    exec(command);
  };

  const applyColor = (color: string, closePalette = true) => {
    exec("foreColor", color);
    setPaletteColor(color);
    rememberColor(color);
    if (closePalette) setPalettePos(null);
  };

  const applyFont = (fontFamily: FontFamilyId) => {
    if (canEdit()) editorStore().patchElement(element.id, { data: { fontFamily } });
    setFontPos(null);
    rootRef.current?.focus();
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

  let style: CSSProperties;
  if (element.kind === "sticky") {
    style = {
      backgroundColor: element.data.fill
        ? cssColor(element.data.fill, STICKY_COLORS[element.data.color])
        : STICKY_COLORS[element.data.color],
      color: element.data.textColor ?? "#111827",
      padding: 12,
      fontSize: 16,
      lineHeight: "22px",
      fontFamily: fontFamilyStack(element.data.fontFamily),
      borderRadius: 4,
      boxShadow: "0 4px 6px -1px rgb(0 0 0 / 0.1), 0 2px 4px -2px rgb(0 0 0 / 0.1)",
    };
  } else {
    style = {
      background: "transparent",
      color: element.data.color,
      fontSize: element.data.fontSize,
      lineHeight: element.data.lineHeight ?? 1.35,
      fontFamily: fontFamilyStack(element.data.fontFamily),
      textAlign: element.data.align,
    };
  }

  return (
    <div
      className="absolute"
      style={{ left: element.x, top: element.y, width: element.w, height: element.h }}
      onPointerDown={(event) => event.stopPropagation()}
      onDoubleClick={(event) => event.stopPropagation()}
    >
      <div
        ref={rootRef}
        contentEditable
        suppressContentEditableWarning
        role="textbox"
        aria-multiline="true"
        spellCheck
        onInput={commitChange}
        onBlur={() => {
          const next = readRoot();
          valueRef.current = next;
          flushLive(next);
          close();
        }}
        onKeyDown={(event) => {
          event.stopPropagation();
          if (event.key === "Escape") {
            event.preventDefault();
            close();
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
        className={
          element.kind === "text" && element.data.nowrap
            ? "h-full w-full resize-none overflow-visible whitespace-pre bg-transparent outline-none"
            : "h-full w-full resize-none overflow-hidden whitespace-pre-wrap break-words bg-transparent outline-none [overflow-wrap:anywhere]"
        }
        style={style}
      >
        {initialChildren}
      </div>
      <div
        className="absolute -top-9 left-0 z-10 flex items-center gap-0.5 rounded-sm border border-line bg-surface p-0.5 shadow-md"
        role="toolbar"
        aria-label="Text formatting"
        onPointerDown={(event) => event.stopPropagation()}
      >
        <button
          ref={fontTriggerRef}
          type="button"
          title="Font"
          aria-label="Font"
          aria-expanded={fontPos !== null}
          onMouseDown={(event) => event.preventDefault()}
          onClick={toggleFontMenu}
          className="inline-flex h-6 min-w-14 cursor-pointer items-center justify-center rounded-xs px-1.5 text-[11px] text-ink-soft hover:bg-surface-muted hover:text-ink"
          style={{ fontFamily: fontFamilyStack(element.data.fontFamily) }}
        >
          {FONT_FAMILIES.find((family) => family.id === (element.data.fontFamily ?? "sans"))?.label ?? "Sans"}
        </button>
        <span className="mx-0.5 h-4 w-px bg-line" aria-hidden />
        {MARK_BUTTONS.map(({ style: mark, label, icon: Icon }) => (
          <button
            key={mark}
            type="button"
            title={label}
            aria-label={label}
            // Keep focus and selection in the editable root.
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => applyStyle(mark)}
            className="inline-flex h-6 w-6 cursor-pointer items-center justify-center rounded-xs text-ink-soft hover:bg-surface-muted hover:text-ink"
          >
            <Icon size={13} aria-hidden />
          </button>
        ))}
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
                  aria-pressed={(element.data.fontFamily ?? "sans") === family.id}
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={() => applyFont(family.id)}
                  className={
                    (element.data.fontFamily ?? "sans") === family.id
                      ? "flex w-full cursor-pointer items-center rounded-xs bg-accent-soft px-2 py-1 text-left text-[13px] text-accent-ink"
                      : "flex w-full cursor-pointer items-center rounded-xs px-2 py-1 text-left text-[13px] text-ink-soft hover:bg-surface-muted"
                  }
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
                  recent.map((color) => (
                    <button
                      key={color}
                      type="button"
                      title={color}
                      aria-label={`Recent colour ${color}`}
                      onMouseDown={(event) => event.preventDefault()}
                      onClick={() => applyColor(color)}
                      className="h-5 w-5 cursor-pointer overflow-hidden rounded-xs border border-line"
                    >
                      <ColorSwatch color={color} className="h-full w-full" />
                    </button>
                  ))
                )}
              </div>
              <p className="mb-1 text-[10px] font-semibold uppercase tracking-wide text-ink-muted">Palette</p>
              <div className="mb-2 flex flex-wrap gap-1">
                {TEXT_COLORS.map((color) => (
                  <button
                    key={color}
                    type="button"
                    title={color}
                    aria-label={`Text colour ${color}`}
                    onMouseDown={(event) => event.preventDefault()}
                    onClick={() => applyColor(color)}
                    className="h-5 w-5 cursor-pointer rounded-xs border border-line"
                    style={{ backgroundColor: color }}
                  />
                ))}
              </div>
              <AlphaSlider
                label="Opacity"
                color={paletteColor}
                onChange={(color) => applyColor(color, false)}
                onCommit={(color) => {
                  rememberColor(color);
                  setPaletteColor(color);
                }}
              />
            </div>,
            document.body,
          )
        : null}
    </div>
  );
}
