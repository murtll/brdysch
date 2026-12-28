// Rich text stored on the element: plain `text` plus style `marks` over character ranges.
// Pure and DOM-free so the editor, the inspector and the canvas renderer agree on the same runs.

import { isColor, normalizeColor } from "./color";

export type TextStyle = "bold" | "italic" | "underline" | "strike";
export type TextListType = "bullet" | "ordered";

export interface TextListItem {
  line: number;
  type: TextListType;
}

export interface TextMark {
  start: number;
  end: number;
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  strike?: boolean;
  color?: string;
}

export interface TextRun {
  text: string;
  bold: boolean;
  italic: boolean;
  underline: boolean;
  strike: boolean;
  color: string | null;
}

export interface RichTextValue {
  text: string;
  marks: TextMark[];
  lists?: TextListItem[];
}

export interface RichTextLine {
  lineIndex: number;
  text: string;
  runs: TextRun[];
  list: TextListType | null;
}

export type RichTextBlock =
  | { kind: "line"; line: RichTextLine }
  | { kind: "bullet" | "ordered"; lines: RichTextLine[] };

const MAX_MARKS = 500;
const MAX_LISTS = 500;

/** Hex colour, optionally with an alpha channel (#rrggbbaa). */
export function isHexColor(value: string): boolean {
  return isColor(value);
}

/** Clamps mark ranges to the text, drops empty/invalid ranges and non-hex colours. */
export function normalizeMarks(text: string, marks: unknown): TextMark[] {
  if (!Array.isArray(marks)) return [];
  const out: TextMark[] = [];
  for (const raw of marks.slice(0, MAX_MARKS)) {
    if (typeof raw !== "object" || raw === null) continue;
    const source = raw as Record<string, unknown>;
    if (typeof source.start !== "number" || typeof source.end !== "number") continue;
    if (!Number.isFinite(source.start) || !Number.isFinite(source.end)) continue;
    const start = Math.max(0, Math.min(text.length, Math.floor(source.start)));
    const end = Math.max(0, Math.min(text.length, Math.floor(source.end)));
    if (end <= start) continue;
    const mark: TextMark = { start, end };
    if (source.bold === true) mark.bold = true;
    if (source.italic === true) mark.italic = true;
    if (source.underline === true) mark.underline = true;
    if (source.strike === true) mark.strike = true;
    if (typeof source.color === "string" && isColor(source.color)) mark.color = normalizeColor(source.color);
    if (mark.bold || mark.italic || mark.underline || mark.strike || mark.color) out.push(mark);
  }
  return out;
}

function sameRun(a: TextRun, b: TextRun): boolean {
  return (
    a.bold === b.bold &&
    a.italic === b.italic &&
    a.underline === b.underline &&
    a.strike === b.strike &&
    a.color === b.color
  );
}

/** Splits `text` into styled runs; overlapping marks combine and adjacent equal runs merge. */
export function parseRuns(text: string, marks: readonly TextMark[]): TextRun[] {
  if (text.length === 0) return [];
  const normalized = normalizeMarks(text, marks);
  const boundaries = new Set<number>([0, text.length]);
  for (const mark of normalized) {
    boundaries.add(mark.start);
    boundaries.add(mark.end);
  }
  const points = [...boundaries].sort((a, b) => a - b);
  const runs: TextRun[] = [];
  for (let index = 0; index < points.length - 1; index += 1) {
    const start = points[index] as number;
    const end = points[index + 1] as number;
    if (end <= start) continue;
    let bold = false;
    let italic = false;
    let underline = false;
    let strike = false;
    let color: string | null = null;
    for (const mark of normalized) {
      if (mark.start > start || mark.end < end) continue;
      if (mark.bold) bold = true;
      if (mark.italic) italic = true;
      if (mark.underline) underline = true;
      if (mark.strike) strike = true;
      if (mark.color) color = mark.color;
    }
    const run: TextRun = { text: text.slice(start, end), bold, italic, underline, strike, color };
    const previous = runs[runs.length - 1];
    if (previous && sameRun(previous, run)) previous.text += run.text;
    else runs.push(run);
  }
  return runs;
}

function runsToMarks(runs: readonly TextRun[]): TextMark[] {
  const marks: TextMark[] = [];
  let offset = 0;
  for (const run of runs) {
    const end = offset + run.text.length;
    if (end > offset && (run.bold || run.italic || run.underline || run.strike || run.color)) {
      const mark: TextMark = { start: offset, end };
      if (run.bold) mark.bold = true;
      if (run.italic) mark.italic = true;
      if (run.underline) mark.underline = true;
      if (run.strike) mark.strike = true;
      if (run.color) mark.color = run.color;
      marks.push(mark);
    }
    offset = end;
  }
  return marks;
}

/** True when the element has text and every run carries `style`. */
export function hasWholeTextStyle(value: RichTextValue, style: TextStyle): boolean {
  if (value.text.length === 0) return false;
  const runs = parseRuns(value.text, value.marks);
  return runs.length > 0 && runs.every((run) => run[style]);
}

/** Toggles `style` across the entire text: turns it off if every run already has it, else on. */
export function toggleWholeTextStyle(value: RichTextValue, style: TextStyle): RichTextValue {
  if (value.text.length === 0) return { text: "", marks: [] };
  const enable = !hasWholeTextStyle(value, style);
  const runs = parseRuns(value.text, value.marks).map((run) => ({ ...run, [style]: enable }));
  return { text: value.text, marks: runsToMarks(runs) };
}

/** Removes per-run colour marks while keeping bold/italic/underline/strike intact. */
export function stripColorMarks(value: RichTextValue): TextMark[] {
  if (value.text.length === 0) return [];
  const runs = parseRuns(value.text, value.marks).map((run) => ({ ...run, color: null }));
  return runsToMarks(runs);
}

/**
 * Returns the single effective colour when every run shares it, or `null` when runs carry
 * different colours.
 */
export function wholeTextColor(value: RichTextValue, baseColor: string): string | null {
  const normalizedBase = normalizeColor(baseColor);
  if (value.text.length === 0) return normalizedBase || null;
  const runs = parseRuns(value.text, value.marks);
  if (runs.length === 0) return normalizedBase || null;
  const first = runs[0]!.color ?? normalizedBase;
  for (let i = 1; i < runs.length; i += 1) {
    if ((runs[i]!.color ?? normalizedBase) !== first) return null;
  }
  return first || null;
}

/** Trims leading and trailing whitespace while shifting marks and list line indices. */
export function trimRichText(value: RichTextValue): RichTextValue {
  const raw = value.text;
  const trimmed = raw.trim();
  if (trimmed.length === 0) return { text: "", marks: [] };
  const leading = raw.length - raw.trimStart().length;
  if (leading === 0 && trimmed.length === raw.length) {
    const marks = normalizeMarks(raw, value.marks);
    const lists = normalizeLists(raw, value.lists);
    return lists.length > 0 ? { text: raw, marks, lists } : { text: raw, marks };
  }
  const marks: TextMark[] = [];
  for (const mark of normalizeMarks(raw, value.marks)) {
    const start = Math.max(0, mark.start - leading);
    const end = Math.min(trimmed.length, mark.end - leading);
    if (end > start) marks.push({ ...mark, start, end });
  }
  const droppedLeadingLines = raw.slice(0, leading).split("\n").length - 1;
  const shiftedLists = normalizeLists(raw, value.lists).map((item) => ({
    line: item.line - droppedLeadingLines,
    type: item.type,
  }));
  const lists = normalizeLists(trimmed, shiftedLists);
  return lists.length > 0 ? { text: trimmed, marks, lists } : { text: trimmed, marks };
}

/** Clamps list entries to valid line indices and deduplicates by line. */
export function normalizeLists(text: string, lists: unknown): TextListItem[] {
  if (!Array.isArray(lists)) return [];
  const lineCount = text.split("\n").length;
  const byLine = new Map<number, TextListType>();
  for (const raw of lists.slice(0, MAX_LISTS)) {
    if (typeof raw !== "object" || raw === null) continue;
    const source = raw as Record<string, unknown>;
    const line = source.line;
    const type = source.type;
    if (typeof line !== "number" || !Number.isInteger(line) || line < 0 || line >= lineCount) continue;
    if (type !== "bullet" && type !== "ordered") continue;
    byLine.set(line, type);
  }
  return [...byLine.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([line, type]) => ({ line, type }));
}

export function hasWholeTextList(value: RichTextValue, type: TextListType): boolean {
  const lineCount = value.text.split("\n").length;
  if (lineCount === 0) return false;
  const lists = normalizeLists(value.text, value.lists);
  if (lists.length !== lineCount) return false;
  return lists.every((item) => item.type === type);
}

export function toggleWholeTextList(value: RichTextValue, type: TextListType): RichTextValue {
  const lists = hasWholeTextList(value, type)
    ? []
    : value.text.split("\n").map((_, line) => ({ line, type }));
  return {
    text: value.text,
    marks: value.marks,
    ...(lists.length > 0 ? { lists } : {}),
  };
}

/** Splits text + marks into per-line runs paired with optional list type. */
export function splitRichTextLines(value: RichTextValue): RichTextLine[] {
  const rawLines = value.text.split("\n");
  const normalizedMarks = normalizeMarks(value.text, value.marks);
  const lists = normalizeLists(value.text, value.lists);
  const listByLine = new Map<number, TextListType>(lists.map((item) => [item.line, item.type]));
  const lines: RichTextLine[] = [];
  let offset = 0;
  for (let lineIndex = 0; lineIndex < rawLines.length; lineIndex += 1) {
    const lineText = rawLines[lineIndex] ?? "";
    const start = offset;
    const end = start + lineText.length;
    offset = end + 1;
    const lineMarks: TextMark[] = [];
    for (const mark of normalizedMarks) {
      if (mark.end <= start || mark.start >= end) continue;
      lineMarks.push({
        ...mark,
        start: Math.max(0, mark.start - start),
        end: Math.min(lineText.length, mark.end - start),
      });
    }
    lines.push({
      lineIndex,
      text: lineText,
      runs: parseRuns(lineText, lineMarks),
      list: listByLine.get(lineIndex) ?? null,
    });
  }
  return lines;
}

/** Groups consecutive bullet/ordered list lines into list blocks and leaves plain lines separate. */
export function groupRichTextBlocks(value: RichTextValue): RichTextBlock[] {
  const lines = splitRichTextLines(value);
  const blocks: RichTextBlock[] = [];
  for (const line of lines) {
    if (line.list === null) {
      blocks.push({ kind: "line", line });
      continue;
    }
    const last = blocks[blocks.length - 1];
    if (last && last.kind === line.list) {
      last.lines.push(line);
    } else {
      blocks.push({ kind: line.list, lines: [line] });
    }
  }
  return blocks;
}


function lineStarts(text: string): number[] {
  const starts = [0];
  for (let i = 0; i < text.length; i += 1) {
    if (text[i] === "\n") starts.push(i + 1);
  }
  return starts;
}

function lineIndexAt(starts: readonly number[], offset: number): number {
  let lo = 0;
  let hi = starts.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if ((starts[mid] ?? 0) <= offset) lo = mid + 1;
    else hi = mid - 1;
  }
  return Math.max(0, hi);
}

/**
 * Re-anchors `marks` and `lists` when plain `text` is edited outside the WYSIWYG editor
 * (e.g. prepending text in the Inspector), preventing style ranges from sliding onto wrong characters.
 */
export function rebaseRichText(value: RichTextValue, nextText: string): RichTextValue {
  const prevText = value.text;
  const prevMarks = normalizeMarks(prevText, value.marks);
  const prevLists = normalizeLists(prevText, value.lists);
  if (nextText === prevText) {
    return prevLists.length > 0 ? { text: prevText, marks: prevMarks, lists: prevLists } : { text: prevText, marks: prevMarks };
  }
  if (nextText.length === 0) {
    const lists = prevLists.filter((item) => item.line === 0);
    return lists.length > 0 ? { text: "", marks: [], lists } : { text: "", marks: [] };
  }

  let prefix = 0;
  const minLen = Math.min(prevText.length, nextText.length);
  while (prefix < minLen && prevText[prefix] === nextText[prefix]) prefix += 1;
  let suffix = 0;
  while (
    suffix < minLen - prefix &&
    prevText[prevText.length - 1 - suffix] === nextText[nextText.length - 1 - suffix]
  ) {
    suffix += 1;
  }

  const editStart = prefix;
  const prevEditEnd = prevText.length - suffix;
  const nextEditEnd = nextText.length - suffix;
  const delta = nextText.length - prevText.length;

  const mapStart = (pos: number): number => {
    if (pos <= editStart) return pos;
    if (pos >= prevEditEnd) return pos + delta;
    return nextEditEnd;
  };
  const mapEnd = (pos: number): number => {
    if (pos <= editStart) return pos;
    if (pos >= prevEditEnd) return pos + delta;
    return editStart;
  };

  const rebasedMarks: TextMark[] = [];
  for (const mark of prevMarks) {
    if (prevText.length > 0 && mark.start === 0 && mark.end === prevText.length) {
      rebasedMarks.push({ ...mark, start: 0, end: nextText.length });
      continue;
    }
    let start: number;
    let end: number;
    if (editStart === prevEditEnd) {
      if (mark.end <= editStart) {
        start = mark.start;
        end = mark.end;
      } else if (mark.start >= editStart) {
        start = mark.start + delta;
        end = mark.end + delta;
      } else {
        start = mark.start;
        end = mark.end + delta;
      }
    } else {
      start = mapStart(mark.start);
      end = mapEnd(mark.end);
    }
    if (end > start) rebasedMarks.push({ ...mark, start, end });
  }
  const marks = normalizeMarks(nextText, rebasedMarks);

  let lists: TextListItem[] = [];
  if (prevLists.length > 0) {
    const wholeBullet = hasWholeTextList({ text: prevText, marks: prevMarks, lists: prevLists }, "bullet");
    const wholeOrdered = hasWholeTextList({ text: prevText, marks: prevMarks, lists: prevLists }, "ordered");
    if (wholeBullet || wholeOrdered) {
      const type: TextListType = wholeOrdered ? "ordered" : "bullet";
      lists = nextText.split("\n").map((_, line) => ({ line, type }));
    } else {
      const prevStarts = lineStarts(prevText);
      const nextStarts = lineStarts(nextText);
      const lineDelta = nextStarts.length - prevStarts.length;
      const firstEditedLine = lineIndexAt(prevStarts, editStart);
      const lastEditedLine = lineIndexAt(
        prevStarts,
        Math.max(editStart, prevEditEnd - (prevEditEnd > editStart ? 1 : 0)),
      );
      const nextFirstLine = lineIndexAt(nextStarts, editStart);
      const nextLastLine = lineIndexAt(
        nextStarts,
        Math.max(editStart, nextEditEnd - (nextEditEnd > editStart ? 1 : 0)),
      );
      const byLine = new Map<number, TextListType>();
      for (const item of prevLists) {
        if (item.line < firstEditedLine) {
          byLine.set(item.line, item.type);
        } else if (item.line > lastEditedLine) {
          const shifted = item.line + lineDelta;
          if (shifted >= 0 && shifted < nextStarts.length) byLine.set(shifted, item.type);
        } else if (
          editStart === prevEditEnd &&
          editStart === (prevStarts[item.line] ?? 0) &&
          nextText.slice(editStart, nextEditEnd).endsWith("\n")
        ) {
          const shifted = item.line + lineDelta;
          if (shifted >= 0 && shifted < nextStarts.length) byLine.set(shifted, item.type);
        } else {
          for (let l = nextFirstLine; l <= nextLastLine; l += 1) {
            if (!byLine.has(l)) byLine.set(l, item.type);
          }
        }
      }
      lists = normalizeLists(
        nextText,
        [...byLine.entries()].map(([line, type]) => ({ line, type })),
      );
    }
  }

  return lists.length > 0 ? { text: nextText, marks, lists } : { text: nextText, marks };
}

/** Reads element data: explicit marks win; legacy markdown markup (if any) is converted once. */
export function readRichText(data: { text?: unknown; marks?: unknown; lists?: unknown }): RichTextValue {
  const text = typeof data.text === "string" ? data.text : "";
  const lists = normalizeLists(text, data.lists);
  const base = Array.isArray(data.marks)
    ? { text, marks: normalizeMarks(text, data.marks) }
    : legacyMarkdownToRich(text);
  return lists.length > 0 ? { ...base, lists } : base;
}

// ---------- Legacy markdown (pre-WYSIWYG elements) ----------

const TEXT_MARKERS: { style: TextStyle; marker: string }[] = [
  { style: "bold", marker: "**" },
  { style: "underline", marker: "__" },
  { style: "strike", marker: "~~" },
  { style: "italic", marker: "*" },
];

function isMarkerChar(text: string, index: number, char: string): boolean {
  return index >= 0 && index < text.length && text[index] === char;
}

function nextOpener(
  text: string,
  from: number,
  to: number,
): { index: number; style: TextStyle; marker: string } | null {
  let best: { index: number; style: TextStyle; marker: string } | null = null;
  for (const { style, marker } of TEXT_MARKERS) {
    let searchFrom = from;
    while (searchFrom < to) {
      const index = text.indexOf(marker, searchFrom);
      if (index === -1 || index + marker.length > to) break;
      if (marker === "*") {
        if (
          (index + 1 < to && isMarkerChar(text, index + 1, "*")) ||
          index + 1 >= to ||
          /\s/.test(text[index + 1] ?? "")
        ) {
          searchFrom = index + 1;
          continue;
        }
      }
      if (best === null || index < best.index || (index === best.index && marker.length > best.marker.length)) {
        best = { index, style, marker };
      }
      break;
    }
  }
  return best;
}

function findClose(text: string, marker: string, from: number, to: number): number {
  let searchFrom = from;
  while (searchFrom < to) {
    const index = text.indexOf(marker, searchFrom);
    if (index === -1 || index + marker.length > to) return -1;
    if (marker === "**") {
      if (index + 2 < to && isMarkerChar(text, index + 2, "*")) return index + 1;
      return index;
    }
    if (marker === "*") {
      if (index + 1 < to && isMarkerChar(text, index + 1, "*")) {
        let skip = index + 1;
        while (skip < to && text[skip] === "*") skip += 1;
        searchFrom = skip;
        continue;
      }
      if (index === from || /\s/.test(text[index - 1] ?? "")) {
        searchFrom = index + 1;
        continue;
      }
      return index;
    }
    return index;
  }
  return -1;
}

interface LegacyRun {
  text: string;
  bold: boolean;
  italic: boolean;
  underline: boolean;
  strike: boolean;
}

function parseLegacyRuns(out: LegacyRun[], text: string, styles: Set<TextStyle>, from: number, to: number): void {
  const emit = (value: string) => {
    if (value.length === 0) return;
    out.push({
      text: value,
      bold: styles.has("bold"),
      italic: styles.has("italic"),
      underline: styles.has("underline"),
      strike: styles.has("strike"),
    });
  };
  let cursor = from;
  while (cursor < to) {
    const opener = nextOpener(text, cursor, to);
    if (opener === null || opener.index >= to) break;
    const close = findClose(text, opener.marker, opener.index + opener.marker.length, to);
    if (close === -1) break;
    emit(text.slice(cursor, opener.index));
    const inner = new Set(styles);
    inner.add(opener.style);
    parseLegacyRuns(out, text, inner, opener.index + opener.marker.length, close);
    cursor = close + opener.marker.length;
  }
  emit(text.slice(cursor, to));
}

export function legacyMarkdownToRich(text: string): RichTextValue {
  const runs: LegacyRun[] = [];
  parseLegacyRuns(runs, text, new Set(), 0, text.length);
  if (runs.length === 0) return { text: "", marks: [] };
  let plain = "";
  const marks: TextMark[] = [];
  for (const run of runs) {
    const start = plain.length;
    plain += run.text;
    if (run.bold || run.italic || run.underline || run.strike) {
      const mark: TextMark = { start, end: plain.length };
      if (run.bold) mark.bold = true;
      if (run.italic) mark.italic = true;
      if (run.underline) mark.underline = true;
      if (run.strike) mark.strike = true;
      marks.push(mark);
    }
  }
  return { text: plain, marks };
}

// ---------- contentEditable DOM tree → text + marks ----------

export interface EditableTextStyle {
  bold: boolean;
  italic: boolean;
  underline: boolean;
  strike: boolean;
  color: string | null;
}

export type EditableNode =
  | { type: "text"; text: string; style: EditableTextStyle }
  | { type: "element"; tag: string; children: EditableNode[] };

const BLOCK_TAGS = new Set([
  "DIV",
  "P",
  "LI",
  "UL",
  "OL",
  "H1",
  "H2",
  "H3",
  "H4",
  "H5",
  "H6",
  "BLOCKQUOTE",
  "PRE",
  "SECTION",
  "ARTICLE",
  "HEADER",
  "FOOTER",
]);

const PLAIN_EDITABLE_STYLE: EditableTextStyle = {
  bold: false,
  italic: false,
  underline: false,
  strike: false,
  color: null,
};

function isBreakNode(node: EditableNode): boolean {
  return node.type === "element" && node.tag.toUpperCase() === "BR";
}

function isBlockNode(node: EditableNode): boolean {
  return node.type === "element" && BLOCK_TAGS.has(node.tag.toUpperCase());
}

function hasAnyContent(nodes: readonly EditableNode[]): boolean {
  for (const node of nodes) {
    if (node.type === "text") {
      if (node.text.length > 0) return true;
      continue;
    }
    if (isBreakNode(node) || isBlockNode(node)) return true;
    if (hasAnyContent(node.children)) return true;
  }
  return false;
}

function stripTrailingBreak(nodes: readonly EditableNode[]): { nodes: EditableNode[]; stripped: boolean } {
  for (let i = nodes.length - 1; i >= 0; i -= 1) {
    const node = nodes[i]!;
    if (node.type === "text") {
      if (node.text.length === 0) continue;
      return { nodes: [...nodes], stripped: false };
    }
    if (isBreakNode(node)) {
      return { nodes: [...nodes.slice(0, i), ...nodes.slice(i + 1)], stripped: true };
    }
    if (isBlockNode(node)) {
      return { nodes: [...nodes], stripped: false };
    }
    const inner = stripTrailingBreak(node.children);
    if (inner.stripped) {
      const copy = [...nodes];
      copy[i] = { ...node, children: inner.nodes };
      return { nodes: copy, stripped: true };
    }
    if (hasAnyContent(node.children)) {
      return { nodes: [...nodes], stripped: false };
    }
  }
  return { nodes: [...nodes], stripped: false };
}

/** A trailing <br> (even wrapped in inline elements like <span><br></span>) is the browser's caret filler. */
function withoutTrailingBreak(nodes: readonly EditableNode[]): EditableNode[] {
  return stripTrailingBreak(nodes).nodes;
}

interface EditablePiece {
  text: string;
  style: EditableTextStyle;
}

interface CollectedLine {
  pieces: EditablePiece[];
  list: TextListType | null;
}

function collectLines(
  raw: readonly EditableNode[],
  activeList: TextListType | null = null,
  inListItem = false,
): CollectedLine[] {
  const nodes = withoutTrailingBreak(raw);
  const lines: CollectedLine[] = [];
  let current: EditablePiece[] = [];
  let trailingBreak = false;
  const currentLineList = inListItem ? activeList : null;

  const walk = (list: readonly EditableNode[]): void => {
    for (const node of list) {
      if (node.type === "text") {
        if (node.text.length === 0) continue;
        current.push({ text: node.text, style: node.style });
        trailingBreak = false;
        continue;
      }
      if (isBreakNode(node)) {
        lines.push({ pieces: current, list: currentLineList });
        current = [];
        trailingBreak = true;
        continue;
      }
      if (isBlockNode(node)) {
        if (current.length > 0) {
          lines.push({ pieces: current, list: currentLineList });
          current = [];
        }
        const tag = node.tag.toUpperCase();
        if (tag === "UL" || tag === "OL") {
          const nextList: TextListType = tag === "OL" ? "ordered" : "bullet";
          if (node.children.length > 0) {
            for (const line of collectLines(node.children, nextList, false)) lines.push(line);
          }
          trailingBreak = false;
          continue;
        }
        if (tag === "LI") {
          for (const line of collectLines(node.children, activeList ?? "bullet", true)) lines.push(line);
          trailingBreak = false;
          continue;
        }
        for (const line of collectLines(node.children, activeList, inListItem)) lines.push(line);
        trailingBreak = false;
        continue;
      }
      walk(node.children);
    }
  };

  walk(nodes);
  if (current.length > 0 || trailingBreak || lines.length === 0) {
    lines.push({ pieces: current, list: currentLineList });
  }
  return lines;
}

/**
 * Serialises contentEditable children into plain text with `\n` line breaks, keeping per-run
 * styles as marks and UL/OL list items as `lists`. Enter creates <div>/<br> line boxes whose
 * textContent has no newline, so block boundaries must become explicit line breaks here.
 */
export function serializeEditable(nodes: readonly EditableNode[]): RichTextValue {
  const lines = collectLines(nodes);
  let text = "";
  const marks: TextMark[] = [];
  const lists: TextListItem[] = [];
  for (let index = 0; index < lines.length; index += 1) {
    if (index > 0) text += "\n";
    const line = lines[index];
    if (line?.list) lists.push({ line: index, type: line.list });
    for (const piece of line?.pieces ?? []) {
      const start = text.length;
      text += piece.text;
      const style = piece.style ?? PLAIN_EDITABLE_STYLE;
      if (!style.bold && !style.italic && !style.underline && !style.strike && style.color === null) continue;
      const mark: TextMark = { start, end: text.length };
      if (style.bold) mark.bold = true;
      if (style.italic) mark.italic = true;
      if (style.underline) mark.underline = true;
      if (style.strike) mark.strike = true;
      if (style.color !== null) mark.color = style.color;
      marks.push(mark);
    }
  }
  return lists.length > 0 ? { text, marks, lists } : { text, marks };
}

// ---------- Clipboard HTML -> RichText & clean insert HTML ----------

const SKIP_HTML_TAGS = new Set(["STYLE", "SCRIPT", "HEAD", "TITLE", "NOSCRIPT", "TEMPLATE", "SVG"]);
const VOID_HTML_TAGS = new Set([
  "AREA", "BASE", "BR", "COL", "EMBED", "HR", "IMG", "INPUT",
  "LINK", "META", "PARAM", "SOURCE", "TRACK", "WBR",
]);
const EXTRA_BLOCK_TAGS = new Set(["TR", "FIGCAPTION", "ADDRESS", "DT", "DD", "MAIN", "ASIDE", "NAV"]);
const BOLD_HTML_TAGS = new Set(["B", "STRONG", "H1", "H2", "H3", "H4", "H5", "H6"]);
const ITALIC_HTML_TAGS = new Set(["I", "EM", "CITE", "VAR", "DFN"]);
const UNDERLINE_HTML_TAGS = new Set(["U", "INS"]);
const STRIKE_HTML_TAGS = new Set(["S", "STRIKE", "DEL"]);

const NAMED_HTML_ENTITIES: Readonly<Record<string, string>> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: "\"",
  apos: "\x27",
  "#39": "\x27",
  nbsp: " ",
};

function decodeHtmlEntities(input: string): string {
  return input
    .replace(/&(#x[0-9a-fA-F]+|#[0-9]+|[a-zA-Z]+);/g, (full, entity: string) => {
      if (entity.startsWith("#x") || entity.startsWith("#X")) {
        const code = Number.parseInt(entity.slice(2), 16);
        return Number.isFinite(code) && code > 0 ? String.fromCodePoint(code) : full;
      }
      if (entity.startsWith("#")) {
        const code = Number.parseInt(entity.slice(1), 10);
        return Number.isFinite(code) && code > 0 ? String.fromCodePoint(code) : full;
      }
      const mapped = NAMED_HTML_ENTITIES[entity.toLowerCase()];
      return mapped ?? full;
    })
    .replace(/\u00a0/g, " ");
}

function cssColorToHex(value: string): string | null {
  const trimmed = value.trim();
  if (isColor(trimmed)) return normalizeColor(trimmed);
  const match = trimmed.match(/^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)(?:\s*,\s*([\d.]+))?\s*\)$/i);
  if (!match) return null;
  const hex = (part: string | undefined): string =>
    Math.max(0, Math.min(255, Number(part ?? 0))).toString(16).padStart(2, "0");
  const alphaRaw = match[4] === undefined ? 1 : Number(match[4]);
  const alpha = Number.isFinite(alphaRaw) ? Math.max(0, Math.min(1, alphaRaw)) : 1;
  const rgb = `#${hex(match[1])}${hex(match[2])}${hex(match[3])}`;
  if (alpha >= 1) return rgb;
  return `${rgb}${Math.round(alpha * 255).toString(16).padStart(2, "0")}`;
}

function readAttr(attrs: string, name: string): string | null {
  const re = new RegExp(`(?:^|\\s)${name}\\s*=\\s*(?:"([^"]*)"|\x27([^\x27]*)\x27|([^\\s>]+))`, "i");
  const match = re.exec(attrs);
  if (!match) return null;
  return decodeHtmlEntities(match[1] ?? match[2] ?? match[3] ?? "");
}

function hasAttr(attrs: string, name: string): boolean {
  const re = new RegExp(`(?:^|\\s)${name}(?=$|\\s|=)`, "i");
  return re.test(attrs);
}

function applyHtmlElementStyle(
  tag: string,
  attrs: string,
  parentStyle: EditableTextStyle,
  parentPreserveWs: boolean,
): { style: EditableTextStyle; preserveWs: boolean } {
  let bold = parentStyle.bold || BOLD_HTML_TAGS.has(tag);
  let italic = parentStyle.italic || ITALIC_HTML_TAGS.has(tag);
  let underline = parentStyle.underline || UNDERLINE_HTML_TAGS.has(tag);
  let strike = parentStyle.strike || STRIKE_HTML_TAGS.has(tag);
  let color = parentStyle.color;
  let preserveWs = parentPreserveWs || tag === "PRE";

  const styleAttr = readAttr(attrs, "style");
  if (styleAttr !== null) {
    const hasDataRun = hasAttr(attrs, "data-run");
    for (const decl of styleAttr.split(";")) {
      const colon = decl.indexOf(":");
      if (colon === -1) continue;
      const prop = decl.slice(0, colon).trim().toLowerCase();
      const val = decl.slice(colon + 1).trim().toLowerCase();
      if (!val) continue;
      if (prop === "font-weight") {
        const numeric = Number(val);
        if (val === "bold" || val === "bolder" || (Number.isFinite(numeric) && numeric >= 600)) {
          bold = true;
        } else if (val === "normal" || val === "lighter" || (Number.isFinite(numeric) && numeric < 600)) {
          bold = false;
        }
      } else if (prop === "font-style") {
        if (val === "italic" || val === "oblique") italic = true;
        else if (val === "normal") italic = false;
      } else if (prop === "text-decoration" || prop === "text-decoration-line") {
        if (val === "none") {
          underline = false;
          strike = false;
        } else {
          if (val.includes("underline")) underline = true;
          if (val.includes("line-through")) strike = true;
        }
      } else if (prop === "white-space") {
        if (val === "pre" || val === "pre-wrap" || val === "break-spaces") preserveWs = true;
        else if (val === "normal" || val === "nowrap" || val === "pre-line") preserveWs = false;
      } else if (prop === "color" && hasDataRun) {
        const parsed = cssColorToHex(decl.slice(colon + 1));
        if (parsed) color = parsed;
      }
    }
  }

  return { style: { bold, italic, underline, strike, color }, preserveWs };
}

type ParsedHtmlNode =
  | { type: "text"; text: string; style: EditableTextStyle; preserveWs: boolean }
  | { type: "element"; tag: string; children: ParsedHtmlNode[] };

function isHtmlBlockTag(tag: string): boolean {
  return BLOCK_TAGS.has(tag) || EXTRA_BLOCK_TAGS.has(tag) || tag === "BR" || tag === "HR";
}

function normalizeParsedHtmlNodes(nodes: readonly ParsedHtmlNode[], insideBlock: boolean): EditableNode[] {
  const out: EditableNode[] = [];
  for (let i = 0; i < nodes.length; i += 1) {
    const node = nodes[i]!;
    if (node.type === "text") {
      if (node.preserveWs) {
        const parts = node.text.split("\n");
        for (let p = 0; p < parts.length; p += 1) {
          if (p > 0) out.push({ type: "element", tag: "BR", children: [] });
          const segment = parts[p] ?? "";
          if (segment.length > 0) out.push({ type: "text", text: segment, style: node.style });
        }
        continue;
      }
      let collapsed = node.text.replace(/[\n\t ]+/g, " ");
      if (insideBlock) {
        const prev = nodes[i - 1];
        const next = nodes[i + 1];
        const prevIsBreak = prev === undefined || (prev.type === "element" && isHtmlBlockTag(prev.tag));
        const nextIsBreak = next === undefined || (next.type === "element" && isHtmlBlockTag(next.tag));
        if (collapsed === " " && (prevIsBreak || nextIsBreak)) continue;
        if (prevIsBreak) collapsed = collapsed.replace(/^ +/, "");
        if (nextIsBreak) collapsed = collapsed.replace(/ +$/, "");
      }
      if (collapsed.length > 0) out.push({ type: "text", text: collapsed, style: node.style });
      continue;
    }

    if (node.tag === "BR" || node.tag === "HR") {
      out.push({ type: "element", tag: "BR", children: [] });
      continue;
    }

    if (node.tag === "TR") {
      const rowChildren: ParsedHtmlNode[] = [];
      let sawCell = false;
      for (const child of node.children) {
        if (child.type === "element" && (child.tag === "TD" || child.tag === "TH")) {
          if (sawCell) {
            rowChildren.push({ type: "text", text: " ", style: PLAIN_EDITABLE_STYLE, preserveWs: false });
          }
          sawCell = true;
          rowChildren.push(...child.children);
        } else {
          rowChildren.push(child);
        }
      }
      out.push({ type: "element", tag: "DIV", children: normalizeParsedHtmlNodes(rowChildren, true) });
      continue;
    }

    const mappedTag = EXTRA_BLOCK_TAGS.has(node.tag) ? "DIV" : node.tag;
    const childIsBlock = BLOCK_TAGS.has(mappedTag);
    out.push({
      type: "element",
      tag: mappedTag,
      children: normalizeParsedHtmlNodes(node.children, childIsBlock),
    });
  }
  return out;
}

function extractHtmlFragment(raw: string): string {
  const normalized = raw.replace(/\r\n?/g, "\n");
  const startMatch = /<!--\s*StartFragment\s*-->/i.exec(normalized);
  const endMatch = /<!--\s*EndFragment\s*-->/i.exec(normalized);
  const sliced =
    startMatch && endMatch && endMatch.index > startMatch.index + startMatch[0].length
      ? normalized.slice(startMatch.index + startMatch[0].length, endMatch.index)
      : normalized;
  return sliced.replace(/<!--[\s\S]*?-->/g, "");
}

/**
 * Parses clipboard HTML into clean rich text: preserves bold/italic/underline/strike and lists
 * while stripping external font-size, font-family and non-editor colours.
 */
export function parseClipboardHtml(rawHtml: string): RichTextValue {
  const html = extractHtmlFragment(rawHtml);
  interface Frame {
    tag: string;
    style: EditableTextStyle;
    preserveWs: boolean;
    children: ParsedHtmlNode[];
  }
  const root: Frame = { tag: "ROOT", style: PLAIN_EDITABLE_STYLE, preserveWs: false, children: [] };
  const stack: Frame[] = [root];

  let cursor = 0;
  while (cursor < html.length) {
    const lt = html.indexOf("<", cursor);
    if (lt === -1) {
      const top = stack[stack.length - 1]!;
      const decoded = decodeHtmlEntities(html.slice(cursor));
      if (decoded.length > 0) {
        top.children.push({ type: "text", text: decoded, style: top.style, preserveWs: top.preserveWs });
      }
      break;
    }
    if (lt > cursor) {
      const top = stack[stack.length - 1]!;
      const decoded = decodeHtmlEntities(html.slice(cursor, lt));
      if (decoded.length > 0) {
        top.children.push({ type: "text", text: decoded, style: top.style, preserveWs: top.preserveWs });
      }
    }
    const gt = html.indexOf(">", lt + 1);
    if (gt === -1) {
      const top = stack[stack.length - 1]!;
      const decoded = decodeHtmlEntities(html.slice(lt));
      if (decoded.length > 0) {
        top.children.push({ type: "text", text: decoded, style: top.style, preserveWs: top.preserveWs });
      }
      break;
    }
    const rawTag = html.slice(lt + 1, gt).trim();
    cursor = gt + 1;
    if (rawTag.length === 0 || rawTag.startsWith("!")) continue;

    if (rawTag.startsWith("/")) {
      const closeName = rawTag.slice(1).trim().split(/\s+/)[0]?.toUpperCase() ?? "";
      for (let i = stack.length - 1; i >= 1; i -= 1) {
        if (stack[i]!.tag === closeName) {
          stack.length = i;
          break;
        }
      }
      continue;
    }

    const selfClosing = rawTag.endsWith("/");
    const body = selfClosing ? rawTag.slice(0, -1).trim() : rawTag;
    const spaceIdx = body.search(/\s/);
    const tag = (spaceIdx === -1 ? body : body.slice(0, spaceIdx)).toUpperCase();
    const attrs = spaceIdx === -1 ? "" : body.slice(spaceIdx + 1);
    if (!tag) continue;

    if (SKIP_HTML_TAGS.has(tag)) {
      if (!selfClosing) {
        const closeRe = new RegExp(`</\\s*${tag}\\s*>`, "i");
        const closeMatch = closeRe.exec(html.slice(cursor));
        cursor = closeMatch ? cursor + closeMatch.index + closeMatch[0].length : html.length;
      }
      continue;
    }

    const parent = stack[stack.length - 1]!;
    if (VOID_HTML_TAGS.has(tag) || selfClosing) {
      if (tag === "BR" || tag === "HR") {
        parent.children.push({ type: "element", tag, children: [] });
      }
      continue;
    }

    const { style, preserveWs } = applyHtmlElementStyle(tag, attrs, parent.style, parent.preserveWs);
    const frame: Frame = { tag, style, preserveWs, children: [] };
    parent.children.push({ type: "element", tag, children: frame.children });
    stack.push(frame);
  }

  return serializeEditable(normalizeParsedHtmlNodes(root.children, true));
}

/** Converts clipboard HTML + plain text into trimmed, normalized RichTextValue (falling back to plain text). */
export function clipboardRichText(html: string, plainText: string): RichTextValue {
  const normalizedPlain = plainText.replace(/\r\n?/g, "\n");
  if (html.trim().length > 0) {
    const parsed = trimRichText(parseClipboardHtml(html));
    if (parsed.text.length > 0) return parsed;
  }
  return trimRichText({ text: normalizedPlain, marks: [] });
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function runsToHtml(runs: readonly TextRun[]): string {
  return runs
    .map((run) => {
      const escaped = escapeHtml(run.text);
      if (!run.bold && !run.italic && !run.underline && !run.strike && !run.color) return escaped;
      const styles: string[] = [];
      if (run.bold) styles.push("font-weight:700");
      if (run.italic) styles.push("font-style:italic");
      const deco = [run.underline ? "underline" : "", run.strike ? "line-through" : ""]
        .filter((part) => part.length > 0)
        .join(" ");
      if (deco) styles.push(`text-decoration:${deco}`);
      if (run.color) styles.push(`color:${run.color}`);
      return `<span data-run style="${styles.join(";")}">${escaped}</span>`;
    })
    .join("");
}

/** Builds clean HTML (no font-size / font-family) for inserting RichTextValue into contentEditable. */
export function richTextToInsertHtml(value: RichTextValue): string {
  if (value.text.length === 0 && (!value.lists || value.lists.length === 0)) return "";
  const blocks = groupRichTextBlocks(value);
  const hasLists = blocks.some((block) => block.kind !== "line");
  if (!hasLists) {
    return blocks
      .map((block) => (block.kind === "line" ? runsToHtml(block.line.runs) : ""))
      .join("<br>");
  }
  return blocks
    .map((block) => {
      if (block.kind === "line") {
        const inner = runsToHtml(block.line.runs);
        return `<div>${inner.length > 0 ? inner : "<br>"}</div>`;
      }
      const tag = block.kind === "ordered" ? "ol" : "ul";
      const items = block.lines
        .map((line) => {
          const inner = runsToHtml(line.runs);
          return `<li>${inner.length > 0 ? inner : "<br>"}</li>`;
        })
        .join("");
      return `<${tag}>${items}</${tag}>`;
    })
    .join("");
}
