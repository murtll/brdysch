import { useCallback, useEffect, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent, type ReactNode } from "react";
import { cssColor } from "@shared/color";
import { STICKY_COLORS } from "@shared/constants";
import { fontFamilyStack, type FontFamilyId } from "@shared/fonts";
import {
  parseRuns,
  readRichText,
  serializeEditable,
  type EditableNode,
  type EditableTextStyle,
  type RichTextValue,
  type TextStyle,
} from "@shared/richtext";
import { isElementLocked } from "@shared/elements";
import { can } from "@shared/permissions";
import type { StickyElement, TextElement } from "@shared/types";
import { useBoardStore } from "@/store/boardStore";
import { TextFormatToolbar } from "./TextFormatToolbar";

const LIVE_PATCH_MS = 120;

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

/** Checks non-inherited text-decoration along every ancestor inside `root`. */
function hasDecoration(node: HTMLElement, root: HTMLElement, keyword: "underline" | "line-through", tagSelector: string): boolean {
  if (node.closest(tagSelector) !== null) return true;
  let current: HTMLElement | null = node;
  while (current !== null && current !== root) {
    if (window.getComputedStyle(current).textDecorationLine.includes(keyword)) return true;
    current = current.parentElement;
  }
  return false;
}

const PLAIN_STYLE: EditableTextStyle = { bold: false, italic: false, underline: false, strike: false, color: null };

function styleOf(parent: HTMLElement, root: HTMLElement, baseColor: string): EditableTextStyle {
  const style = window.getComputedStyle(parent);
  const bold = style.fontWeight === "bold" || Number(style.fontWeight) >= 600;
  const italic = style.fontStyle === "italic" || parent.closest("i, em") !== null;
  const underline = hasDecoration(parent, root, "underline", "u");
  const strike = hasDecoration(parent, root, "line-through", "s, strike, del");
  const color = style.color && style.color !== baseColor ? rgbToHex(style.color) : null;
  return { bold, italic, underline, strike, color };
}

/** Mirror of the edited DOM as serialisable nodes; block tags keep the browser's line breaks. */
function domToEditable(node: Node, root: HTMLElement, baseColor: string): EditableNode[] {
  if (node.nodeType === Node.TEXT_NODE) {
    const value = node.nodeValue ?? "";
    if (value.length === 0) return [];
    const parent = node.parentElement;
    const style = parent && parent !== root && root.contains(parent) ? styleOf(parent, root, baseColor) : PLAIN_STYLE;
    return [{ type: "text", text: value, style }];
  }
  if (node.nodeType !== Node.ELEMENT_NODE) return [];
  const tag = (node as Element).tagName;
  if (tag === "BR") return [{ type: "element", tag, children: [] }];
  const children: EditableNode[] = [];
  for (const child of Array.from(node.childNodes)) children.push(...domToEditable(child, root, baseColor));
  return [{ type: "element", tag, children }];
}

/** Reads the contentEditable root into text + marks; `<div>`/`<br>` line breaks survive as `\n`. */
function readDom(root: HTMLElement): RichTextValue {
  const baseColor = window.getComputedStyle(root).color;
  const nodes: EditableNode[] = [];
  for (const child of Array.from(root.childNodes)) nodes.push(...domToEditable(child, root, baseColor));
  return serializeEditable(nodes);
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

function hasExplicitSelection(root: HTMLElement): boolean {
  const selection = window.getSelection();
  if (!selection || selection.rangeCount === 0) return false;
  const range = selection.getRangeAt(0);
  return !range.collapsed && root.contains(range.commonAncestorContainer);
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
  const [activeStyles, setActiveStyles] = useState<Partial<Record<TextStyle, boolean>>>({});

  const refreshActiveStyles = useCallback(() => {
    const root = rootRef.current;
    if (!root || typeof document.queryCommandState !== "function") return;
    const selection = window.getSelection();
    if (!selection || selection.rangeCount === 0 || !root.contains(selection.anchorNode)) return;
    setActiveStyles({
      bold: document.queryCommandState("bold"),
      italic: document.queryCommandState("italic"),
      underline: document.queryCommandState("underline"),
      strike: document.queryCommandState("strikeThrough"),
    });
  }, []);

  const editorStore = () => useBoardStore.getState();
  const canEdit = () => {
    const store = editorStore();
    const current = store.elements[element.id];
    if (!current || (isElementLocked(current) && !can(store.role, "element:lock"))) return false;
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

  const syncLive = () => {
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
    syncLive();
  };

  const selectAllText = () => {
    const root = rootRef.current;
    if (!root) return;
    root.focus();
    const range = document.createRange();
    range.selectNodeContents(root);
    const selection = window.getSelection();
    selection?.removeAllRanges();
    selection?.addRange(range);
    refreshActiveStyles();
  };

  const onEdgePointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    event.preventDefault();
    event.stopPropagation();
    selectAllText();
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
    refreshActiveStyles();
    document.addEventListener("selectionchange", refreshActiveStyles);
    return () => document.removeEventListener("selectionchange", refreshActiveStyles);
  }, [refreshActiveStyles]);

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
    // Without an explicit selection, apply formatting to the whole text so users don't have to drag-highlight.
    if (!hasExplicitSelection(root) && (root.textContent ?? "").length > 0) {
      selectAllText();
    }
    document.execCommand(command, false, value);
    commitChange();
    refreshActiveStyles();
  };

  const applyStyle = (style: TextStyle) => {
    // execCommand wraps the selection in b/i/u/strike natively — no marker characters in the text.
    const command = style === "strike" ? "strikeThrough" : style;
    exec(command);
  };

  const applyColor = (color: string) => {
    exec("foreColor", cssColor(color, color) ?? color);
  };

  const applyFont = (fontFamily: FontFamilyId) => {
    if (canEdit()) editorStore().patchElement(element.id, { data: { fontFamily } });
    rootRef.current?.focus();
    refreshActiveStyles();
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
      color: cssColor(element.data.color, "#111827"),
      fontSize: element.data.fontSize,
      lineHeight: element.data.lineHeight ?? 1.35,
      fontFamily: fontFamilyStack(element.data.fontFamily),
      textAlign: element.data.align,
    };
  }

  const baseColor = element.kind === "sticky" ? (element.data.textColor ?? "#111827") : element.data.color;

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
      {/* Clicking any edge of the text box selects all text so styles can be applied at once. */}
      <div
        aria-hidden
        title="Click edge to select all text"
        onMouseDown={(event) => event.preventDefault()}
        onPointerDown={onEdgePointerDown}
        className="absolute -top-[4px] inset-x-0 h-[8px] cursor-pointer"
      />
      <div
        aria-hidden
        title="Click edge to select all text"
        onMouseDown={(event) => event.preventDefault()}
        onPointerDown={onEdgePointerDown}
        className="absolute -bottom-[4px] inset-x-0 h-[8px] cursor-pointer"
      />
      <div
        aria-hidden
        title="Click edge to select all text"
        onMouseDown={(event) => event.preventDefault()}
        onPointerDown={onEdgePointerDown}
        className="absolute -left-[4px] inset-y-0 w-[8px] cursor-pointer"
      />
      <div
        aria-hidden
        title="Click edge to select all text"
        onMouseDown={(event) => event.preventDefault()}
        onPointerDown={onEdgePointerDown}
        className="absolute -right-[4px] inset-y-0 w-[8px] cursor-pointer"
      />
      <TextFormatToolbar
        className="absolute -top-9 left-0 z-10"
        activeStyles={activeStyles}
        color={baseColor}
        onStyle={applyStyle}
        onColor={(color) => applyColor(color)}
        fontFamily={element.data.fontFamily}
        onFont={applyFont}
      />
    </div>
  );
}
