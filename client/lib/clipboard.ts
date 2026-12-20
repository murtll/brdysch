import type { Element } from "@shared/types";

// In-memory clipboard for canvas elements. The OS clipboard is only used for text (invite links).
let elements: Element[] = [];

export function setClipboard(source: readonly Element[]): void {
  elements = source.map((element) => structuredClone(element));
}

export function getClipboard(): Element[] {
  return elements.map((element) => structuredClone(element));
}

export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}
