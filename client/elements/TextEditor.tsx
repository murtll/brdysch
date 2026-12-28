import { useCallback, useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { clsx } from "clsx";
import { cssColor } from "@shared/color";
import { STICKY_COLORS } from "@shared/constants";
import { fontFamilyStack } from "@shared/fonts";
import {
  clipboardRichText,
  groupRichTextBlocks,
  readRichText,
  richTextToInsertHtml,
  serializeEditable,
  type EditableNode,
  type EditableTextStyle,
  type RichTextValue,
  type TextListType,
  type TextRun,
  type TextStyle,
} from "@shared/richtext";
import { isElementLocked, isElementLockedForAll } from "@shared/elements";
import { can } from "@shared/permissions";
import { shapeTextBox } from "@shared/textMeasure";
import type { ShapeElement, StickyElement, TextElement, TextVerticalAlign } from "@shared/types";
import { buildPastedTextPatch, maxPastedTextWidth } from "@/lib/textSize";
import { useBoardStore } from "@/store/boardStore";
import { useViewportStore, viewportSize } from "@/store/viewportStore";
import { useTextEditorBridge } from "./textEditorBridge";

function runsToNodes(runs: readonly TextRun[]): ReactNode {
  if (runs.length === 0) return <br />;
  return runs.map((run, index) => {
    const style: CSSProperties = {
      fontWeight: run.bold ? 700 : undefined,
      fontStyle: run.italic ? "italic" : undefined,
      textDecoration:
        [run.underline ? "underline" : "", run.strike ? "line-through" : ""]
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

/** Reads the element's text + marks + lists into block/list DOM nodes so per-line list commands work natively. */
function runsToChildren(value: RichTextValue): ReactNode[] {
  if (value.text.length === 0 && (!value.lists || value.lists.length === 0)) return [<br key="empty" />];
  const blocks = groupRichTextBlocks(value);
  return blocks.map((block, index) => {
    if (block.kind === "line") {
      return <div key={index}>{runsToNodes(block.line.runs)}</div>;
    }
    const Tag = block.kind === "ordered" ? "ol" : "ul";
    return (
      <Tag key={index}>
        {block.lines.map((line) => (
          <li key={line.lineIndex}>{runsToNodes(line.runs)}</li>
        ))}
      </Tag>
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

/** Reads the contentEditable root into text + marks + lists; `<div>`/`<br>`/`<li>` keep line breaks. */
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

function selectionColor(root: HTMLElement): string | null {
  const baseHex = rgbToHex(window.getComputedStyle(root).color);
  const selection = window.getSelection();
  if (!selection || selection.rangeCount === 0 || !root.contains(selection.anchorNode)) {
    return baseHex;
  }
  const range = selection.getRangeAt(0);
  if (range.collapsed) {
    const anchorEl =
      range.startContainer instanceof HTMLElement
        ? range.startContainer
        : range.startContainer.parentElement;
    const target = anchorEl && root.contains(anchorEl) ? anchorEl : root;
    return rgbToHex(window.getComputedStyle(target).color) ?? baseHex;
  }

  const colors = new Set<string>();
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  let node: Node | null = walker.nextNode();
  while (node !== null) {
    const textNode = node as Text;
    const len = textNode.length;
    if (len > 0) {
      let overlaps = true;
      if (textNode === range.startContainer && range.startOffset >= len) overlaps = false;
      else if (textNode === range.endContainer && range.endOffset <= 0) overlaps = false;
      else {
        try {
          if (range.comparePoint(textNode, len) === -1 || range.comparePoint(textNode, 0) === 1) {
            overlaps = false;
          }
        } catch {
          overlaps = false;
        }
      }
      if (overlaps) {
        const parent = textNode.parentElement;
        const target = parent && root.contains(parent) ? parent : root;
        const hex = rgbToHex(window.getComputedStyle(target).color);
        if (hex) {
          colors.add(hex);
          if (colors.size > 1) return null;
        }
      }
    }
    node = walker.nextNode();
  }
  if (colors.size === 1) return [...colors][0]!;
  if (colors.size > 1) return null;
  const fallbackEl =
    range.startContainer instanceof HTMLElement
      ? range.startContainer
      : range.startContainer.parentElement;
  const target = fallbackEl && root.contains(fallbackEl) ? fallbackEl : root;
  return rgbToHex(window.getComputedStyle(target).color) ?? baseHex;
}

function hasExplicitSelection(root: HTMLElement): boolean {
  const selection = window.getSelection();
  if (!selection || selection.rangeCount === 0) return false;
  const range = selection.getRangeAt(0);
  return !range.collapsed && root.contains(range.commonAncestorContainer);
}

function isEditableTextElement(
  el: { kind: string } | undefined,
): el is StickyElement | TextElement | ShapeElement {
  return el !== undefined && (el.kind === "sticky" || el.kind === "text" || el.kind === "shape");
}

function sameRichText(
  current: StickyElement | TextElement | ShapeElement | undefined,
  next: RichTextValue,
): boolean {
  if (!current) return false;
  return (
    (current.data.text ?? "") === next.text &&
    JSON.stringify(current.data.marks ?? []) === JSON.stringify(next.marks) &&
    JSON.stringify(current.data.lists ?? []) === JSON.stringify(next.lists ?? [])
  );
}

export function TextEditor({ element }: { element: StickyElement | TextElement | ShapeElement }) {
  const initial = readRichText(element.data);
  // Built once: re-renders (e.g. opening the palette) must not overwrite the DOM the user edited.
  const initialChildren = useRef(runsToChildren(initial)).current;
  const rootRef = useRef<HTMLDivElement | null>(null);
  const valueRef = useRef<RichTextValue>(initial);
  const closingRef = useRef(false);
  const initialBaseColor =
    element.kind === "text"
      ? cssColor(element.data.color, "#111827")
      : cssColor(element.data.textColor ?? "#111827", "#111827");
  const [activeStyles, setActiveStyles] = useState<Partial<Record<TextStyle, boolean>>>({});
  const [activeLists, setActiveLists] = useState<{ bullet?: boolean; ordered?: boolean }>({});
  const [activeColor, setActiveColor] = useState<string | null>(initialBaseColor);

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

  const editorStore = () => useBoardStore.getState();
  const canEdit = () => {
    const store = editorStore();
    const current = store.elements[element.id];
    if (!current || isElementLockedForAll(current) || (isElementLocked(current) && !can(store.role, "element:lock"))) return false;
    return store.connection === "online" && store.role !== null;
  };

  // Every keystroke updates the local element immediately (the box auto-fits with the text);
  // boardStore's per-element patch queue collapses a burst into one in-flight server update.
  const syncLive = () => {
    if (!canEdit()) return;
    const value = valueRef.current;
    const current = editorStore().elements[element.id];
    if (isEditableTextElement(current) && sameRichText(current, value)) {
      return;
    }
    editorStore().patchElement(
      element.id,
      { data: { text: value.text, marks: value.marks, lists: value.lists ?? [] } },
      { live: true },
    );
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

  const insertCleanHtml = (html: string, plainFallback: string) => {
    if (typeof document.execCommand === "function" && document.execCommand("insertHTML", false, html)) {
      return;
    }
    const selection = window.getSelection();
    if (!selection || selection.rangeCount === 0) return;
    const range = selection.getRangeAt(0);
    range.deleteContents();
    const fragment = range.createContextualFragment(html);
    const lastNode = fragment.lastChild;
    if (lastNode) {
      range.insertNode(fragment);
      range.setStartAfter(lastNode);
      range.collapse(true);
      selection.removeAllRanges();
      selection.addRange(range);
    } else if (plainFallback.length > 0) {
      const textNode = document.createTextNode(plainFallback);
      range.insertNode(textNode);
      range.setStartAfter(textNode);
      range.collapse(true);
      selection.removeAllRanges();
      selection.addRange(range);
    }
  };

  const commitPasteChange = () => {
    const next = readRoot();
    valueRef.current = next;
    if (!canEdit()) return;
    const store = editorStore();
    const current = store.elements[element.id];
    if (current?.kind === "text") {
      const maxWidth = maxPastedTextWidth(viewportSize().w, useViewportStore.getState().k);
      const patch = buildPastedTextPatch(current, next, maxWidth);
      if (!sameRichText(current, next) || patch.w !== undefined) {
        store.patchElement(element.id, patch, { live: true });
      }
      return;
    }
    if (isEditableTextElement(current) && !sameRichText(current, next)) {
      store.patchElement(
        element.id,
        { data: { text: next.text, marks: next.marks, lists: next.lists ?? [] } },
        { live: true },
      );
    }
  };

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

  const close = (preserveUnwritten = false) => {
    if (closingRef.current) return;
    closingRef.current = true;
    const value = valueRef.current;
    const store = editorStore();
    const current = store.elements[element.id];
    const unchanged = isEditableTextElement(current) && sameRichText(current, value);
    if (!unchanged && canEdit()) {
      store.patchElement(element.id, { data: { text: value.text, marks: value.marks, lists: value.lists ?? [] } });
    }
    store.setEditing(null, preserveUnwritten ? { preserveUnwritten: true } : undefined);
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

  // Canvas clicks can unmount the editor before blur fires; flush the latest rich text on unmount.
  useEffect(() => {
    return () => {
      if (!closingRef.current && canEdit()) {
        const current = useBoardStore.getState().elements[element.id];
        if (isEditableTextElement(current) && !sameRichText(current, valueRef.current)) {
          useBoardStore.getState().patchElement(
            element.id,
            { data: { text: valueRef.current.text, marks: valueRef.current.marks, lists: valueRef.current.lists ?? [] } },
            { live: true },
          );
        }
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [element.id]);

  const exec = (command: string, value?: string) => {
    const root = rootRef.current;
    if (!root) return;
    root.focus({ preventScroll: true });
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

  let style: CSSProperties;
  if (element.kind === "sticky") {
    style = {
      background: "transparent",
      color: element.data.textColor ?? "#111827",
      fontSize: element.data.fontSize ?? 16,
      lineHeight: element.data.lineHeight ?? 1.375,
      textAlign: element.data.align ?? "center",
      fontFamily: fontFamilyStack(element.data.fontFamily),
    };
  } else if (element.kind === "shape") {
    style = {
      background: "transparent",
      color: cssColor(element.data.textColor ?? "#111827", "#111827"),
      fontSize: element.data.fontSize ?? 16,
      lineHeight: element.data.lineHeight ?? 1.35,
      fontFamily: fontFamilyStack(element.data.fontFamily),
      textAlign: element.data.align ?? "center",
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

  const currentAlign =
    element.kind === "shape" || element.kind === "sticky"
      ? (element.data.align ?? "center")
      : element.data.align;
  const currentVAlign: TextVerticalAlign =
    element.kind === "shape" || element.kind === "sticky" ? (element.data.vAlign ?? "middle") : "top";
  const verticalClass =
    currentVAlign === "top"
      ? "justify-start"
      : currentVAlign === "bottom"
        ? "justify-end"
        : "justify-center";

  const shapePadding =
    element.kind === "shape"
      ? shapeTextBox(element.data.shape, element.w, element.h, element.data.strokeWidth)
      : null;

  const editableNode = (
    <div
      ref={rootRef}
      contentEditable
      suppressContentEditableWarning
      role="textbox"
      aria-multiline="true"
      spellCheck
      data-align={currentAlign}
      onInput={commitChange}
      onPaste={(event) => {
        event.preventDefault();
        event.stopPropagation();
        if (!canEdit() || !rootRef.current) return;
        const html = event.clipboardData?.getData("text/html") ?? "";
        const plain = event.clipboardData?.getData("text/plain") ?? "";
        const rich = clipboardRichText(html, plain);
        if (rich.text.length === 0 && (!rich.lists || rich.lists.length === 0)) return;
        const cleanHtml = richTextToInsertHtml(rich);
        insertCleanHtml(cleanHtml, rich.text);
        commitPasteChange();
        refreshActiveStyles();
      }}
      onBlur={(event) => {
        const next = readRoot();
        valueRef.current = next;
        syncLive();
        const related = event.relatedTarget;
        const preserveUnwritten =
          related instanceof Element &&
          related.closest("[data-selection-toolbar=\"true\"], [data-toolbar-submenu=\"true\"]") !== null;
        close(preserveUnwritten);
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
        element.kind === "text" && element.data.nowrap !== false
          ? "rt-content h-full w-full resize-none overflow-visible whitespace-pre bg-transparent outline-none"
          : "rt-content max-h-full w-full resize-none overflow-hidden whitespace-pre-wrap break-words bg-transparent outline-none [overflow-wrap:anywhere]"
      }
      style={style}
    >
      {initialChildren}
    </div>
  );

  return (
    <div
      className="absolute"
      style={{ left: element.x, top: element.y, width: element.w, height: element.h }}
      onPointerDown={(event) => {
        event.stopPropagation();
        if ((element.kind === "shape" || element.kind === "sticky") && event.target !== rootRef.current) {
          rootRef.current?.focus({ preventScroll: true });
        }
      }}
      onDoubleClick={(event) => event.stopPropagation()}
    >
      {shapePadding ? (
        <div
          className={clsx("flex h-full w-full flex-col overflow-hidden", verticalClass)}
          style={{
            padding: `${shapePadding.padTop}px ${shapePadding.padRight}px ${shapePadding.padBottom}px ${shapePadding.padLeft}px`,
          }}
        >
          {editableNode}
        </div>
      ) : element.kind === "sticky" ? (
        <div
          className={clsx("flex h-full w-full flex-col overflow-hidden rounded-[4px] shadow-md", verticalClass)}
          style={{
            backgroundColor: element.data.fill
              ? cssColor(element.data.fill, STICKY_COLORS[element.data.color])
              : STICKY_COLORS[element.data.color],
            padding: 12,
          }}
        >
          {editableNode}
        </div>
      ) : (
        editableNode
      )}
    </div>
  );
}
