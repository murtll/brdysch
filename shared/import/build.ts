// Turns a parsed ImportedBoard into real board elements: shifts the imported content to the
// requested anchor, renumbers z, and fills in uploaded image references.

import { MIN_SIZE, createElement } from "../elements";
import type { Element, Id } from "../types";
import type { ImportedBoard, MaterializedImage } from "./types";

export interface BuildImportedElementsInput {
  board: ImportedBoard;
  boardId: Id;
  userId: Id;
  /** World position the centre of the imported content should land on. */
  anchor: { x: number; y: number };
  /** z of the first imported element; subsequent elements go above it in source order. */
  zStart: number;
  now: number;
  newId: () => Id;
  /** Uploaded images keyed by ImportedAsset.id; assets missing here are skipped. */
  images: ReadonlyMap<string, MaterializedImage>;
}

export interface BuiltImport {
  elements: Element[];
  skipped: number;
}

export function importedBounds(board: ImportedBoard): { x: number; y: number; w: number; h: number } | null {
  const elements = board.elements.filter((element) => element.kind !== "image" || element.assetId !== undefined);
  if (elements.length === 0) return null;
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const element of elements) {
    minX = Math.min(minX, element.x);
    minY = Math.min(minY, element.y);
    maxX = Math.max(maxX, element.x + element.w);
    maxY = Math.max(maxY, element.y + element.h);
  }
  return { x: minX, y: minY, w: maxX - minX, h: maxY - minY };
}

export function buildImportedElements(input: BuildImportedElementsInput): BuiltImport {
  const bounds = importedBounds(input.board);
  const offsetX = bounds ? input.anchor.x - (bounds.x + bounds.w / 2) : 0;
  const offsetY = bounds ? input.anchor.y - (bounds.y + bounds.h / 2) : 0;
  const ordered = [...input.board.elements].sort((a, b) => a.z - b.z);
  const elements: Element[] = [];
  let skipped = 0;

  for (const imported of ordered) {
    let data = imported.data;
    if (imported.kind === "image") {
      const image = imported.assetId === undefined ? undefined : input.images.get(imported.assetId);
      if (!image) {
        skipped += 1;
        continue;
      }
      data = {
        ...(imported.data["crop"] === undefined ? {} : { crop: imported.data["crop"] }),
        uploadId: image.uploadId,
        url: image.url,
        naturalW: image.naturalW,
        naturalH: image.naturalH,
        alt: "",
      };
    }
    // MIN_SIZE clamps each side independently; scale both up together so an imported image keeps its aspect.
    let w = imported.w;
    let h = imported.h;
    if (imported.kind === "image") {
      const min = MIN_SIZE.image;
      const scale = Math.max(1, min.w / Math.max(1, w), min.h / Math.max(1, h));
      w *= scale;
      h *= scale;
    }
    elements.push(
      createElement(imported.kind, {
        id: input.newId(),
        boardId: input.boardId,
        createdBy: input.userId,
        x: imported.x + offsetX,
        y: imported.y + offsetY,
        w,
        h,
        z: input.zStart + elements.length,
        now: input.now,
        data: { ...data },
      }),
    );
  }
  return { elements, skipped };
}

/** Splits element lists into server-sized batches (the REST batch endpoint caps one request). */
export function chunkElements(elements: readonly Element[], size = 100): Element[][] {
  if (size <= 0) throw new Error("chunk size must be positive");
  const chunks: Element[][] = [];
  for (let i = 0; i < elements.length; i += size) chunks.push(elements.slice(i, i + size));
  return chunks;
}
