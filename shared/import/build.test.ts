import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { buildImportedElements, chunkElements, importedBounds } from "./build";
import { parseBpmn } from "./bpmn";
import type { Element } from "../types";
import type { ImportedAsset, ImportedBoard } from "./types";

const EXAMPLE_BPMN = fileURLToPath(new URL("../../examples/bpmn/order-process.bpmn", import.meta.url));

function board(overrides: Partial<ImportedBoard> = {}): ImportedBoard {
  return {
    format: "bpmn",
    elements: [],
    assets: [],
    summary: {},
    notes: [],
    ...overrides,
  };
}

describe("importedBounds", () => {
  it("returns the union of every imported element", () => {
    const parsed = board({
      elements: [
        { kind: "text", x: 10, y: 20, w: 100, h: 30, z: 1, data: { text: "a" } },
        { kind: "shape", x: -40, y: 60, w: 80, h: 50, z: 2, data: {} },
      ],
    });
    expect(importedBounds(parsed)).toEqual({ x: -40, y: 20, w: 150, h: 90 });
    expect(importedBounds(board())).toBeNull();
  });
});

describe("buildImportedElements", () => {
  const image: ImportedAsset = {
    id: "asset-1",
    filename: "a.png",
    mime: "image/png",
    dataUrl: "data:image/png;base64,AA==",
    width: 10,
    height: 10,
  };

  it("centres the imported content on the anchor and keeps z order", () => {
    const parsed = board({
      elements: [
        { kind: "shape", x: 0, y: 0, w: 100, h: 100, z: 5, data: { shape: "rect", fill: "#ffffff", stroke: "#111827", strokeWidth: 2 } },
        { kind: "text", x: 200, y: 100, w: 100, h: 20, z: 2, data: { text: "hi", fontSize: 16, align: "left", color: "#111827", marks: [] } },
      ],
    });
    let i = 0;
    const built = buildImportedElements({
      board: parsed,
      boardId: "b1",
      userId: "u1",
      anchor: { x: 1000, y: 500 },
      zStart: 20,
      now: 1,
      newId: () => `id-${i++}`,
      images: new Map(),
    });
    // Bounds: x 0..300, y 0..120 → centre (150, 60); shift to (1000, 500) = (+850, +440).
    expect(built.elements.map((element) => element.kind)).toEqual(["text", "shape"]);
    expect(built.elements.map((element) => [element.x, element.y, element.z])).toEqual([
      [1050, 540, 20],
      [850, 440, 21],
    ]);
    expect(built.elements[0]?.data).toMatchObject({ text: "hi" });
  });

  it("fills image elements from materialized uploads and skips the ones without one", () => {
    const parsed = board({
      elements: [
        { kind: "image", x: 0, y: 0, w: 100, h: 100, z: 1, data: {}, assetId: "asset-1" },
        { kind: "image", x: 100, y: 0, w: 100, h: 100, z: 2, data: {}, assetId: "asset-missing" },
      ],
      assets: [image],
    });
    const built = buildImportedElements({
      board: parsed,
      boardId: "b1",
      userId: "u1",
      anchor: { x: 0, y: 0 },
      zStart: 1,
      now: 1,
      newId: () => crypto.randomUUID(),
      images: new Map([["asset-1", { uploadId: "up-1", url: "/uploads/up-1.png", naturalW: 10, naturalH: 10 }]]),
    });
    expect(built.elements).toHaveLength(1);
    expect(built.elements[0]?.data).toMatchObject({ uploadId: "up-1", url: "/uploads/up-1.png", naturalW: 10, naturalH: 10 });
    expect(built.skipped).toBe(1);
  });

  it("chunks element lists for the batch endpoint", () => {
    const items = Array.from({ length: 230 }, (_, index) => ({ id: `id-${index}` }) as unknown as Element);
    expect(chunkElements(items).map((chunk) => chunk.length)).toEqual([100, 100, 30]);
    expect(chunkElements([])).toEqual([]);
  });
});

describe("BPMN example file", () => {
  it("imports the shipped example diagram with lanes, nodes, labels and flows", () => {
    const xml = readFileSync(EXAMPLE_BPMN, "utf8");
    const parsed = parseBpmn(xml);
    expect(parsed.summary).toMatchObject({ shape: 9, text: 11, arrow: 6 });
    const arrows = parsed.elements.filter((element) => element.kind === "arrow");
    expect(arrows.every((arrow) => (arrow.data["points"] as number[]).length === 4)).toBe(true);
    const labels = parsed.elements.filter((element) => element.kind === "text").map((element) => element.data["text"]);
    expect(labels).toEqual(expect.arrayContaining(["Sales", "Warehouse", "Review order", "Payment received?", "Yes", "No"]));
    expect(parsed.notes.some((note) => note.includes("straightened"))).toBe(true);
  });
});
