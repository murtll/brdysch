// Format detection and dispatch for board import. Pure, no DOM.

import { parseBpmn } from "./bpmn";
import { MIRO_RTB_EXPLANATION, parseMiroClipboard, looksLikeMiroClipboard } from "./miro";
import { parseUnidrawClipboard, parseUnidrawJson } from "./unidraw";
import { ImportParseError, type ImportFormat, type ImportedBoard } from "./types";
import { parseXml } from "./xml";

export * from "./types";

export interface ParsedImport {
  board: ImportedBoard;
  /** Format actually detected when the caller did not pin one. */
  format: ImportFormat;
}

export function detectImportFormat(source: string): ImportFormat | null {
  const trimmed = source.trim();
  if (trimmed.length === 0) return null;
  if (looksLikeMiroClipboard(trimmed)) return "miro";
  if (source.includes("unidraw-data-v2")) return "unidraw";
  if (trimmed.startsWith("{")) {
    try {
      const parsed = JSON.parse(trimmed) as Record<string, unknown>;
      if (parsed["type"] === "unidraw" || parsed["type"] === "unidraw/clipboard") return "unidraw";
      if (typeof parsed["data"] === "object" && parsed["data"] !== null) {
        const data = parsed["data"] as Record<string, unknown>;
        if (Array.isArray(data["objects"])) return "miro";
      }
    } catch {
      return null;
    }
    return null;
  }
  if (trimmed.startsWith("<")) {
    try {
      const root = parseXml(trimmed);
      if (root.name === "definitions") return "bpmn";
    } catch {
      return null;
    }
  }
  return null;
}

/** Parses imported content in the requested format; falls back to auto-detection when `format` is null. */
export function parseImport(source: string, format: ImportFormat | null): ParsedImport {
  const resolved = format ?? detectImportFormat(source);
  if (resolved === null) {
    throw new ImportParseError("Could not recognise the file format. Choose the format you want to import.");
  }
  switch (resolved) {
    case "miro":
      return { board: parseMiroClipboard(source), format: "miro" };
    case "unidraw": {
      const clipboard = parseUnidrawClipboard(source);
      if (clipboard) return { board: clipboard, format: "unidraw" };
      return { board: parseUnidrawJson(source), format: "unidraw" };
    }
    case "bpmn":
      return { board: parseBpmn(source), format: "bpmn" };
  }
}

export { MIRO_RTB_EXPLANATION };
