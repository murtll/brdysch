import { tablePlainText } from "@shared/table";
import type { Element } from "@shared/types";

export const BRDYSCH_CLIPBOARD_MIME = "application/x-brdysch-clipboard";

// In-memory clipboard for canvas elements. On copy we also overwrite the OS clipboard so any
// previously copied screenshot/image does not shadow pasted board elements.
let elements: Element[] = [];
let clipboardGeneration = 0;
let osClipboardSynced = false;
let mimeWritten = false;
let lastPastedImageSignature: string | null = null;

export interface ClipboardImageFileMeta {
  type: string;
  size: number;
  name: string;
}

export function setClipboard(source: readonly Element[]): void {
  elements = source.map((element) => structuredClone(element));
  clipboardGeneration += 1;
  osClipboardSynced = false;
  mimeWritten = false;
}

export function getClipboard(): Element[] {
  return elements.map((element) => structuredClone(element));
}

export function elementsPlainText(source: readonly Element[]): string {
  const parts: string[] = [];
  for (const element of source) {
    if (element.kind === "sticky" || element.kind === "text" || element.kind === "shape") {
      const text = element.data.text ?? "";
      if (text.length > 0) parts.push(text);
    } else if (element.kind === "table") {
      const text = tablePlainText(element.data);
      if (text.length > 0) parts.push(text);
    }
  }
  return parts.join("\n");
}

export function imageFilesSignature(files: readonly ClipboardImageFileMeta[]): string {
  return files.map((file) => `${file.type}\0${file.size}\0${file.name}`).join("\n");
}

export function markOsClipboardSynced(generation = clipboardGeneration): void {
  if (generation === clipboardGeneration) osClipboardSynced = true;
}

export function recordPastedImageFiles(files: readonly ClipboardImageFileMeta[]): void {
  lastPastedImageSignature = files.length > 0 ? imageFilesSignature(files) : null;
}

export function writeElementsToClipboardData(
  data: Pick<DataTransfer, "setData">,
  source: readonly Element[],
): void {
  data.setData("text/plain", elementsPlainText(source));
  try {
    data.setData(BRDYSCH_CLIPBOARD_MIME, "1");
    mimeWritten = true;
  } catch {
    // Some environments restrict non-standard DataTransfer MIME types.
  }
  markOsClipboardSynced();
}

/**
 * Best-effort async OS clipboard overwrite for browsers (notably Safari without a DOM selection)
 * where Cmd+C may not fire a `copy` event.
 */
export async function syncElementsToOsClipboard(source: readonly Element[]): Promise<boolean> {
  if (source.length === 0) return false;
  const generation = clipboardGeneration;
  const text = elementsPlainText(source);
  try {
    if (typeof navigator === "undefined" || typeof navigator.clipboard?.writeText !== "function") return false;
    await navigator.clipboard.writeText(text);
    markOsClipboardSynced(generation);
    return true;
  } catch {
    return false;
  }
}

/**
 * Prefers the element clipboard when no images are present, or when OS clipboard overwrite failed
 * and the clipboard still carries the exact image pasted before copying elements.
 */
export function shouldPasteBoardElements(files: readonly ClipboardImageFileMeta[]): boolean {
  if (elements.length === 0) return false;
  if (files.length === 0) return true;
  if (!osClipboardSynced && lastPastedImageSignature !== null && imageFilesSignature(files) === lastPastedImageSignature) {
    return true;
  }
  return false;
}

export type BoardPasteKind = "elements" | "images" | "text" | "none";

export function classifyBoardPaste(payload: {
  hasClipboardData: boolean;
  hasBoardMime: boolean;
  files: readonly ClipboardImageFileMeta[];
  text: string;
}): BoardPasteKind {
  if (elements.length > 0 && payload.hasBoardMime) return "elements";
  if (payload.files.length > 0) {
    return shouldPasteBoardElements(payload.files) ? "elements" : "images";
  }
  if (elements.length > 0 && !payload.hasClipboardData) return "elements";
  const hasText = payload.text.trim().length > 0;
  if (elements.length > 0 && !mimeWritten) {
    if (!hasText || payload.text === elementsPlainText(elements)) return "elements";
  }
  if (hasText) return "text";
  return "none";
}

export function resetClipboardForTest(): void {
  elements = [];
  clipboardGeneration += 1;
  osClipboardSynced = false;
  mimeWritten = false;
  lastPastedImageSignature = null;
}

export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}
