// Intermediate representation shared by the Miro / UniDraw / BPMN 2.0 importers and the board writer.

export type ImportFormat = "miro" | "unidraw" | "bpmn";

export const IMPORT_FORMATS: readonly ImportFormat[] = ["miro", "unidraw", "bpmn"];

export const IMPORT_FORMAT_LABEL: Record<ImportFormat, string> = {
  miro: "Miro",
  unidraw: "UniDraw",
  bpmn: "BPMN 2.0",
};

/** A parse failure whose message is safe and useful to show to the user. */
export class ImportParseError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ImportParseError";
  }
}

export type ImportedElementKind = "sticky" | "text" | "shape" | "arrow" | "freehand" | "image";

export const IMPORTED_KIND_LABEL: Record<ImportedElementKind, string> = {
  sticky: "Sticky notes",
  text: "Text",
  shape: "Shapes",
  arrow: "Arrows",
  freehand: "Drawings",
  image: "Images",
};

export interface ImportedAsset {
  id: string;
  filename: string;
  mime: string;
  /** data:<mime>;base64,<payload> */
  dataUrl: string;
  width: number;
  height: number;
}

export interface ImportedElement {
  kind: ImportedElementKind;
  x: number;
  y: number;
  w: number;
  h: number;
  /** Source paint order; sorted ascending and renumbered on insert. */
  z: number;
  data: Record<string, unknown>;
  /** Image elements only: the asset whose upload fills in uploadId/url/natural size. */
  assetId?: string;
}

export interface ImportedBoard {
  format: ImportFormat;
  elements: ImportedElement[];
  assets: ImportedAsset[];
  /** Counts per result kind plus `skipped` for source objects that could not be imported. */
  summary: Record<string, number>;
  /** Human-readable simplifications and omissions, already counted when repeated. */
  notes: string[];
}

export interface MaterializedImage {
  uploadId: string;
  url: string;
  naturalW: number;
  naturalH: number;
}

/** Accumulates parsed content, summary counts and de-duplicated notes across a parser. */
export class ImportCollector {
  readonly elements: ImportedElement[] = [];
  readonly assets: ImportedAsset[] = [];
  readonly summary: Record<string, number> = {};
  private readonly noteCounts = new Map<string, number>();

  constructor(readonly format: ImportFormat) {}

  add(element: ImportedElement): void {
    this.elements.push(element);
    this.summary[element.kind] = (this.summary[element.kind] ?? 0) + 1;
  }

  addAsset(asset: ImportedAsset): void {
    this.assets.push(asset);
  }

  skip(count = 1): void {
    if (count <= 0) return;
    this.summary["skipped"] = (this.summary["skipped"] ?? 0) + count;
  }

  note(message: string, count = 1): void {
    if (count <= 0) return;
    this.noteCounts.set(message, (this.noteCounts.get(message) ?? 0) + count);
  }

  finish(): ImportedBoard {
    const notes = [...this.noteCounts.entries()].map(([message, count]) =>
      count > 1 ? `${message} (${count})` : message,
    );
    return {
      format: this.format,
      elements: this.elements,
      assets: this.assets,
      summary: { ...this.summary },
      notes,
    };
  }
}

export function finiteNumber(value: unknown, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

export function round2(value: number): number {
  return Number.isFinite(value) ? Math.round(value * 100) / 100 : 0;
}
