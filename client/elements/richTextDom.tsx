import type { CSSProperties, ReactNode } from "react";
import {
  groupRichTextBlocks,
  serializeEditable,
  type EditableNode,
  type EditableTextStyle,
  type RichTextValue,
  type TextRun,
} from "@shared/richtext";

export function runsToNodes(runs: readonly TextRun[]): ReactNode {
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

/** Reads text + marks + lists into block/list DOM nodes so per-line list commands work natively. */
export function runsToChildren(value: RichTextValue): ReactNode[] {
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
function hasDecoration(
  node: HTMLElement,
  root: HTMLElement,
  keyword: "underline" | "line-through",
  tagSelector: string,
): boolean {
  if (node.closest(tagSelector) !== null) return true;
  let current: HTMLElement | null = node;
  while (current !== null && current !== root) {
    if (window.getComputedStyle(current).textDecorationLine.includes(keyword)) return true;
    current = current.parentElement;
  }
  return false;
}

const PLAIN_STYLE: EditableTextStyle = { bold: false, italic: false, underline: false, strike: false, color: null };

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
export function readDomRichText(root: HTMLElement): RichTextValue {
  const baseColor = window.getComputedStyle(root).color;
  const nodes: EditableNode[] = [];
  for (const child of Array.from(root.childNodes)) nodes.push(...domToEditable(child, root, baseColor));
  return serializeEditable(nodes);
}

export function hasExplicitDomSelection(root: HTMLElement): boolean {
  const selection = window.getSelection();
  if (!selection || selection.rangeCount === 0) return false;
  const range = selection.getRangeAt(0);
  return !range.collapsed && root.contains(range.commonAncestorContainer);
}

export function insertCleanRichHtml(html: string, plainFallback: string): void {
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
}

export function selectionColor(root: HTMLElement): string | null {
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
