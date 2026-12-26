import type { MaterializedImage } from "@shared/import/types";
import { encodeMiroClipboardForTests } from "@shared/import/miro";
import type { Element } from "@shared/types";
import { describe, expect, it, vi } from "vitest";
import { importResultMessage, runImport, type ImportDeps } from "./runImport";

const PNG_1PX_BASE64 =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

function unidrawDoc(count: number): string {
  const elements = Array.from({ length: count }, (_, i) => ({
    id: `e${i}`,
    type: "text",
    schema: 2,
    position: { x: i * 20, y: 0 },
    size: { width: 100, height: 30 },
    zIndex: i,
    alpha: 100,
    isDeleted: false,
    isDTO: true,
    text: `<p>Note ${i}</p>`,
    style: { tfs: 16, tc: "#111827", ta: "s" },
  }));
  return JSON.stringify({ type: "unidraw", version: 1, elements, files: {} });
}

function fakeDeps(overrides: Partial<ImportDeps> = {}): ImportDeps & {
  uploaded: string[];
  batches: number[];
  images: MaterializedImage;
} {
  const uploaded: string[] = [];
  const batches: number[] = [];
  const images: MaterializedImage = { uploadId: "u1", url: "/uploads/u1.png", naturalW: 1, naturalH: 1 };
  const deps = {
    uploaded,
    batches,
    images,
    uploadImage: vi.fn(async (asset: { id: string }) => {
      uploaded.push(asset.id);
      return images;
    }),
    createBatch: vi.fn(async (elements: Element[]) => {
      batches.push(elements.length);
      return { elements, rev: 7 };
    }),
    ...overrides,
  };
  return deps as ImportDeps & { uploaded: string[]; batches: number[]; images: MaterializedImage };
}

const BASE_INPUT = {
  boardId: "b1",
  userId: "u1",
  existingCount: 0,
  anchor: { x: 0, y: 0 },
  zStart: 10,
  now: 1_700_000_000_000,
};

describe("runImport", () => {
  it("anchors the imported content at the requested point and numbers z from zStart", async () => {
    const deps = fakeDeps();
    let counter = 0;
    const result = await runImport({
      ...BASE_INPUT,
      source: unidrawDoc(2),
      format: "unidraw",
      newId: () => `id-${counter++}`,
      deps,
    });
    // Two 100×30 texts at x=0 and x=20 → bounds 120×30, centre (60, 15); anchor (0,0) shifts by (-60,-15).
    expect(result.elements.map((element) => [element.x, element.y])).toEqual([
      [-60, -15],
      [-40, -15],
    ]);
    expect(result.elements.map((element) => element.z)).toEqual([10, 11]);
    expect(result.elements.every((element) => element.boardId === "b1" && element.createdBy === "u1")).toBe(true);
    expect(result.elements.every((element) => element.createdAt === BASE_INPUT.now)).toBe(true);
  });

  it("uploads only assets referenced by image elements and fills their upload fields", async () => {
    const doc = JSON.stringify({
      type: "unidraw",
      version: 1,
      elements: [
        { id: "i1", type: "image", schema: 2, position: { x: 0, y: 0 }, size: { width: 50, height: 50 }, zIndex: 1, alpha: 100, isDeleted: false, isDTO: true, fileId: "f1", crop: { width: 1, height: 1 } },
      ],
      files: { f1: { dataURL: `data:image/png;base64,${PNG_1PX_BASE64}` } },
    });
    const deps = fakeDeps();
    const result = await runImport({ ...BASE_INPUT, source: doc, format: "unidraw", newId: () => crypto.randomUUID(), deps });
    expect(deps.uploaded).toEqual(["f1"]);
    const image = result.elements[0];
    expect(image?.kind).toBe("image");
    expect(image?.data).toMatchObject({ uploadId: "u1", url: "/uploads/u1.png", naturalW: 1, naturalH: 1 });
    expect(result.uploadedImages).toBe(1);
  });

  it("drops image elements whose upload failed and reports them as skipped", async () => {
    const doc = JSON.stringify({
      type: "unidraw",
      version: 1,
      elements: [
        { id: "i1", type: "image", schema: 2, position: { x: 0, y: 0 }, size: { width: 50, height: 50 }, zIndex: 1, alpha: 100, isDeleted: false, isDTO: true, fileId: "f1", crop: { width: 1, height: 1 } },
        { id: "t1", type: "text", schema: 2, position: { x: 0, y: 0 }, size: { width: 50, height: 20 }, zIndex: 2, alpha: 100, isDeleted: false, isDTO: true, text: "<p>kept</p>", style: {} },
      ],
      files: { f1: { dataURL: `data:image/png;base64,${PNG_1PX_BASE64}` } },
    });
    const deps = fakeDeps({ uploadImage: vi.fn(async () => Promise.reject(new Error("upload_too_large"))) });
    const result = await runImport({ ...BASE_INPUT, source: doc, format: "unidraw", newId: () => crypto.randomUUID(), deps });
    expect(result.elements.map((element) => element.kind)).toEqual(["text"]);
    expect(result.failedImages).toBe(1);
    expect(result.board.summary["skipped"]).toBe(1);
  });

  it("splits large boards into batches the server accepts", async () => {
    const deps = fakeDeps();
    let counter = 0;
    const result = await runImport({
      ...BASE_INPUT,
      source: unidrawDoc(250),
      format: "unidraw",
      newId: () => `el-${counter++}`,
      deps,
    });
    expect(result.elements).toHaveLength(250);
    expect(deps.batches).toEqual([100, 100, 50]);
  });

  it("refuses an import that would overflow the board before uploading anything", async () => {
    const deps = fakeDeps();
    await expect(
      runImport({
        ...BASE_INPUT,
        existingCount: 1999,
        source: unidrawDoc(3),
        format: "unidraw",
        newId: () => crypto.randomUUID(),
        deps,
      }),
    ).rejects.toThrow(/can hold/);
    expect(deps.uploadImage).not.toHaveBeenCalled();
    expect(deps.createBatch).not.toHaveBeenCalled();
  });

  it("applies chosen replacements for unbundled fonts and notes them", async () => {
    const doc = JSON.stringify({
      type: "unidraw",
      version: 1,
      elements: [
        { id: "t", type: "text", schema: 2, position: { x: 0, y: 0 }, size: { width: 200, height: 40 }, zIndex: 1, alpha: 100, isDeleted: false, isDTO: true, text: "<p>Hello</p>", style: { tfs: 12, tff: "Neue Haas Unica, Segoe UI Emoji", tc: "#111827", ta: "s" } },
      ],
      files: {},
    });
    const deps = fakeDeps();
    const result = await runImport({
      ...BASE_INPUT,
      source: doc,
      format: "unidraw",
      fontChoices: { "neue haas unica": "serif" },
      newId: () => crypto.randomUUID(),
      deps,
    });
    const text = result.elements[0];
    expect(text?.data).toMatchObject({ fontFamily: "serif" });
    expect((text?.data as Record<string, unknown>)["fontName"]).toBeUndefined();
    expect(result.board.notes.some((note) => note.includes('Font "neue haas unica" is not bundled and was replaced with EB Garamond'))).toBe(true);
  });

  it("re-fits imported text boxes to the app font when a text measurer is provided", async () => {
    // Stub: every glyph is 0.9 × fontSize wide — much wider than the stub box assumes.
    const measure = (value: string, style: { fontSize: number }) => value.length * style.fontSize * 0.9;
    const doc = JSON.stringify({
      type: "unidraw",
      version: 1,
      elements: [
        { id: "t", type: "text", schema: 2, position: { x: 0, y: 0 }, size: { width: 60, height: 14 }, zIndex: 1, alpha: 100, isDeleted: false, isDTO: true, text: "<p>aaaaaaaaaa</p>", style: { tfs: 10, tc: "#111827", ta: "s" } },
      ],
      files: {},
    });
    const deps = fakeDeps({ measureText: measure });
    const result = await runImport({ ...BASE_INPUT, source: doc, format: "unidraw", newId: () => crypto.randomUUID(), deps });
    const text = result.elements[0];
    expect(text?.kind).toBe("text");
    expect((text?.data as { fontSize: number }).fontSize).toBeLessThan(10);
    expect(text?.w).toBe(60);
  });

  it("trims empty space from imported UniDraw shape labels and tall text boxes while staying centred", async () => {
    const measure = (value: string, style: { fontSize: number }) => value.length * style.fontSize * 0.6;
    const doc = JSON.stringify({
      type: "unidraw",
      version: 1,
      elements: [
        {
          id: "s1",
          type: "shape",
          shape: "1",
          schema: 2,
          position: { x: 0, y: 0 },
          size: { width: 260, height: 64 },
          zIndex: 1,
          alpha: 100,
          isDeleted: false,
          isDTO: true,
          text: "<p>WARM-UP</p>",
          style: { fc: "#fef3c7", sc: "#92400e", sr: [100, 100, 100, 100], tfs: 24, ta: "m", tva: "m" },
        },
        {
          id: "t1",
          type: "text",
          schema: 2,
          position: { x: 0, y: 100 },
          size: { width: 200, height: 60 },
          zIndex: 2,
          alpha: 100,
          isDeleted: false,
          isDTO: true,
          text: "<p>Note</p>",
          style: { tfs: 20, tlh: 1.1, tw: true, ta: "s" },
        },
      ],
      files: {},
    });
    const deps = fakeDeps({ measureText: measure });
    const result = await runImport({ ...BASE_INPUT, source: doc, format: "unidraw", newId: () => crypto.randomUUID(), deps });
    const shape = result.elements.find((el) => el.kind === "shape");
    const label = result.elements.find((el) => el.kind === "text" && el.data["text"] === "WARM-UP");
    const wrapped = result.elements.find((el) => el.kind === "text" && el.data["text"] === "Note");
    // "WARM-UP" is 7 * 24 * 0.6 = 100.8 → ceil 101 + 2 pad = 103px wide, 27px tall, centred in shape.
    expect(label?.w).toBe(103);
    expect(label?.h).toBe(27);
    expect(label!.x + label!.w / 2).toBeCloseTo(shape!.x + shape!.w / 2);
    expect(label!.y + label!.h / 2).toBeCloseTo(shape!.y + shape!.h / 2);
    // Wrapped text keeps its 200px wrap width and drops the extra vertical slack (60 → 22).
    expect(wrapped?.w).toBe(200);
    expect(wrapped?.h).toBe(22);
  });

  it("fits small 12px UniDraw labels to their actual line height without 24px slack", async () => {
    const measure = (value: string, style: { fontSize: number }) => value.length * style.fontSize * 0.6;
    const doc = JSON.stringify({
      type: "unidraw",
      version: 1,
      elements: [
        {
          id: "s1",
          type: "shape",
          shape: "1",
          schema: 2,
          position: { x: 0, y: 0 },
          size: { width: 120, height: 32 },
          zIndex: 1,
          alpha: 100,
          isDeleted: false,
          isDTO: true,
          text: "<p>WARM-UP</p>",
          style: { fc: "#fef3c7", sc: "#92400e", sr: [100, 100, 100, 100], tfs: 12, ta: "m", tva: "m" },
        },
      ],
      files: {},
    });
    const deps = fakeDeps({ measureText: measure });
    const result = await runImport({ ...BASE_INPUT, source: doc, format: "unidraw", newId: () => crypto.randomUUID(), deps });
    const label = result.elements.find((el) => el.kind === "text");
    expect(label?.h).toBe(Math.ceil(12 * 1.1));
  });

  it("imports a Miro clipboard payload and formats a result message", async () => {
    const payload = {
      data: {
        objects: [
          {
            id: "0",
            type: 14,
            widgetData: {
              type: "sticker",
              json: {
                _parent: null,
                _position: { offsetPx: { x: 100, y: 100 }, schema: "canvasOffsetPx" },
                size: { width: 120, height: 120 },
                scale: { scale: 1 },
                rotation: { rotation: 0 },
                text: "<p>Hello</p>",
                style: "{}",
              },
            },
          },
        ],
      },
    };
    const deps = fakeDeps();
    const result = await runImport({
      ...BASE_INPUT,
      source: encodeMiroClipboardForTests(payload),
      format: "miro",
      newId: () => crypto.randomUUID(),
      deps,
    });
    expect(result.elements).toHaveLength(1);
    expect(importResultMessage(result, "miro")).toBe("Imported 1 element from Miro.");
  });
});
