// Orchestrates one board import: parse, upload embedded images, then create the elements in
// server-sized batches. Side effects are injected so the flow is testable without a browser.

import { MAX_ELEMENTS_PER_BOARD } from "@shared/constants";
import { buildImportedElements, chunkElements } from "@shared/import/build";
import { fitImportedTextElements, type TextMeasure } from "@shared/import/fit";
import { applyImportFontChoices, unmatchedImportFonts, type UnmatchedImportFont } from "@shared/import/fonts";
import { parseImport } from "@shared/import/index";
import { fontFamilyPreset, type FontFamilyId } from "@shared/fonts";
import type { ImportedAsset, ImportedBoard, ImportFormat, MaterializedImage } from "@shared/import/types";
import type { Element, Id } from "@shared/types";

const BATCH_SIZE = 100;

export type ImportProgress =
  | { phase: "upload"; done: number; total: number }
  | { phase: "create"; done: number; total: number };

export interface ImportDeps {
  uploadImage(asset: ImportedAsset): Promise<MaterializedImage>;
  createBatch(elements: Element[]): Promise<{ elements: Element[]; rev: number }>;
  /** Canvas text measurement used to re-fit imported text boxes to the app's wider font. */
  measureText?: TextMeasure;
  onProgress?(progress: ImportProgress): void;
}

export interface RunImportInput {
  source: string;
  format: ImportFormat | null;
  /** Replacement presets chosen for imported fonts that are not bundled. */
  fontChoices?: Readonly<Record<string, FontFamilyId>>;
  boardId: Id;
  userId: Id;
  existingCount: number;
  anchor: { x: number; y: number };
  zStart: number;
  now: number;
  newId: () => Id;
  deps: ImportDeps;
}

export interface RunImportResult {
  board: ImportedBoard;
  elements: Element[];
  uploadedImages: number;
  failedImages: number;
}

export class ImportCapacityError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ImportCapacityError";
  }
}

/** Thrown when the file uses fonts the app does not bundle and the user must choose replacements first. */
export class ImportFontChoiceError extends Error {
  constructor(message = "Choose a replacement for the fonts that are not bundled.") {
    super(message);
    this.name = "ImportFontChoiceError";
  }
}

export async function runImport(input: RunImportInput): Promise<RunImportResult> {
  const parsed = parseImport(input.source, input.format);
  const unmatched = unmatchedImportFonts(parsed.board);
  const withFontsBase = applyImportFontChoices(parsed.board, input.fontChoices ?? {});
  const withFonts =
    unmatched.length === 0
      ? withFontsBase
      : {
          ...withFontsBase,
          notes: [
            ...withFontsBase.notes,
            ...unmatched.map((font) => {
              const choice = input.fontChoices?.[font.name];
              const family = fontFamilyPreset(choice).label;
              return `Font "${font.name}" is not bundled and was replaced with ${family}`;
            }),
          ],
        };
  const measureText = input.deps.measureText;
  const board = measureText
    ? { ...withFonts, elements: fitImportedTextElements(withFonts.elements, measureText) }
    : withFonts;
  // Only upload assets that actually produced an image element.
  const referenced = new Set(
    board.elements.map((element) => element.assetId).filter((id): id is string => id !== undefined),
  );
  const assets = board.assets.filter((asset) => referenced.has(asset.id));

  const plannedCount = board.elements.length;
  if (input.existingCount + plannedCount > MAX_ELEMENTS_PER_BOARD) {
    throw new ImportCapacityError(
      `This board has ${input.existingCount} elements and can hold ${MAX_ELEMENTS_PER_BOARD}; the import needs room for ${plannedCount} more.`,
    );
  }

  const images = new Map<Id, MaterializedImage>();
  let failedImages = 0;
  for (let index = 0; index < assets.length; index += 1) {
    const asset = assets[index];
    if (!asset) continue;
    input.deps.onProgress?.({ phase: "upload", done: index, total: assets.length });
    try {
      images.set(asset.id, await input.deps.uploadImage(asset));
    } catch {
      failedImages += 1;
    }
  }
  input.deps.onProgress?.({ phase: "upload", done: assets.length, total: assets.length });

  const built = buildImportedElements({
    board,
    boardId: input.boardId,
    userId: input.userId,
    anchor: input.anchor,
    zStart: input.zStart,
    now: input.now,
    newId: input.newId,
    images,
  });

  const created: Element[] = [];
  const chunks = chunkElements(built.elements, BATCH_SIZE);
  for (let index = 0; index < chunks.length; index += 1) {
    const chunk = chunks[index];
    if (!chunk) continue;
    input.deps.onProgress?.({ phase: "create", done: created.length, total: built.elements.length });
    const snapshot = await input.deps.createBatch(chunk);
    created.push(...snapshot.elements);
  }
  input.deps.onProgress?.({ phase: "create", done: built.elements.length, total: built.elements.length });

  // Images whose upload failed or that were not even referenced are dropped by buildImportedElements.
  const skipped = (board.summary["skipped"] ?? 0) + built.skipped;
  const summary = { ...board.summary };
  delete summary["skipped"];
  if (skipped > 0) summary["skipped"] = skipped;
  return { board: { ...board, summary }, elements: created, uploadedImages: images.size, failedImages };
}

export interface ImportPreview {
  detectedFormat: ImportFormat;
  /** Fonts used by the file that are not bundled; non-empty means the dialog asks for replacements. */
  unmatchedFonts: UnmatchedImportFont[];
}

/** Parses without side effects so the dialog can ask about unbundled fonts before importing. */
export function previewImportFonts(source: string, format: ImportFormat | null): ImportPreview {
  const parsed = parseImport(source, format);
  return { detectedFormat: parsed.format, unmatchedFonts: unmatchedImportFonts(parsed.board) };
}

/** One-line result message shown in the dialog after a successful import. */
export function importResultMessage(result: RunImportResult, format: ImportFormat): string {
  const count = result.elements.length;
  const label = format === "bpmn" ? "BPMN 2.0" : format === "unidraw" ? "UniDraw" : "Miro";
  return `Imported ${count} element${count === 1 ? "" : "s"} from ${label}.`;
}
