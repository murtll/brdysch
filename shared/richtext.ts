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

/** A trailing <br> is the browser's caret filler for an empty line, not a line break of its own. */
function withoutTrailingBreak(nodes: readonly EditableNode[]): EditableNode[] {
  const last = nodes[nodes.length - 1];
  return last !== undefined && isBreakNode(last) ? nodes.slice(0, -1) : [...nodes];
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
