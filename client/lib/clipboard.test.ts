import { createElement } from "@shared/elements";
import type { ElementKind } from "@shared/types";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  BRDYSCH_CLIPBOARD_MIME,
  classifyBoardPaste,
  elementsPlainText,
  recordPastedImageFiles,
  resetClipboardForTest,
  setClipboard,
  shouldPasteBoardElements,
  syncElementsToOsClipboard,
  writeElementsToClipboardData,
} from "./clipboard";

function imageFile(name = "image.png", size = 1024, type = "image/png") {
  return { name, size, type };
}

function makeElement(kind: ElementKind, id: string, data?: Record<string, unknown>) {
  return createElement(kind, { id, boardId: "b1", createdBy: "u1", x: 0, y: 0, data });
}

describe("board clipboard & OS sync", () => {
  beforeEach(() => {
    resetClipboardForTest();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("extracts plain text from text-bearing elements and ignores non-text kinds", () => {
    const sticky = makeElement("sticky", "e1", { text: "Note A" });
    const shape = makeElement("shape", "e2", { text: "" });
    const text = makeElement("text", "e3", { text: "Heading" });
    const table = makeElement("table", "e5");
    if (table.kind === "table") table.data.cells[0]![0] = { text: "Cell 1" };
    const image = makeElement("image", "e4");

    expect(elementsPlainText([sticky, shape, text, table, image])).toBe("Note A\nHeading\nCell 1\t\t");
    expect(elementsPlainText([shape, image])).toBe("");
  });

  it("overwrites DataTransfer on copy and marks OS clipboard synced", () => {
    const sticky = makeElement("sticky", "e1", { text: "Copied note" });
    const shot = imageFile("image.png", 45231);

    recordPastedImageFiles([shot]);
    setClipboard([sticky]);

    const entries = new Map<string, string>();
    writeElementsToClipboardData({ setData: (type, value) => entries.set(type, value) }, [sticky]);

    expect(entries.get("text/plain")).toBe("Copied note");
    expect(entries.get(BRDYSCH_CLIPBOARD_MIME)).toBe("1");
    // OS clipboard was cleared on copy, so a newly arriving image (even matching old metadata) is pasted.
    expect(shouldPasteBoardElements([shot])).toBe(false);
    // And when the OS clipboard has no images, the copied element is pasted.
    expect(shouldPasteBoardElements([])).toBe(true);
  });

  it("falls back to element paste when OS clipboard sync failed and the previously pasted image is still present", () => {
    const rect = makeElement("shape", "e1");
    const oldShot = imageFile("image.png", 45231);
    const newShot = imageFile("image.png", 98765);

    recordPastedImageFiles([oldShot]);
    setClipboard([rect]);

    expect(shouldPasteBoardElements([oldShot])).toBe(true);
    expect(shouldPasteBoardElements([newShot])).toBe(false);
  });

  it("syncs OS clipboard via navigator.clipboard.writeText and ignores stale async completions", async () => {
    let resolveFirst!: () => void;
    const writeText = vi
      .fn<(text: string) => Promise<void>>()
      .mockImplementationOnce(() => new Promise<void>((resolve) => { resolveFirst = resolve; }))
      .mockResolvedValueOnce(undefined);
    vi.stubGlobal("navigator", { clipboard: { writeText } });

    const first = makeElement("text", "e1", { text: "First" });
    const second = makeElement("text", "e2", { text: "Second" });
    const oldShot = imageFile("image.png", 1200);

    recordPastedImageFiles([oldShot]);
    setClipboard([first]);
    const firstSync = syncElementsToOsClipboard([first]);

    // A newer copy invalidates the in-flight first sync.
    setClipboard([second]);
    resolveFirst();
    await firstSync;

    // Second copy has not synced yet, so stale image still triggers element fallback.
    expect(shouldPasteBoardElements([oldShot])).toBe(true);

    await expect(syncElementsToOsClipboard([second])).resolves.toBe(true);
    expect(writeText).toHaveBeenNthCalledWith(1, "First");
    expect(writeText).toHaveBeenNthCalledWith(2, "Second");
    // Now synced: any image seen afterwards is treated as freshly copied.
    expect(shouldPasteBoardElements([oldShot])).toBe(false);
  });
});

describe("classifyBoardPaste", () => {
  beforeEach(() => {
    resetClipboardForTest();
  });

  it("prefers board elements when the Brdysch clipboard MIME is present", () => {
    const note = makeElement("sticky", "e1", { text: "Todo" });
    setClipboard([note]);
    writeElementsToClipboardData({ setData: () => {} }, [note]);

    expect(
      classifyBoardPaste({
        hasClipboardData: true,
        hasBoardMime: true,
        files: [],
        text: "Todo",
      }),
    ).toBe("elements");
  });

  it("pastes OS text as a new text element when external copy overwrote the Brdysch MIME", () => {
    const note = makeElement("sticky", "e1", { text: "Todo" });
    setClipboard([note]);
    writeElementsToClipboardData({ setData: () => {} }, [note]);

    expect(
      classifyBoardPaste({
        hasClipboardData: true,
        hasBoardMime: false,
        files: [],
        text: "Copied from browser",
      }),
    ).toBe("text");
  });

  it("supports Safari fallback matching elementsPlainText and switches to text when OS text differs", () => {
    const note = makeElement("sticky", "e1", { text: "Copied note" });
    setClipboard([note]);

    expect(
      classifyBoardPaste({
        hasClipboardData: true,
        hasBoardMime: false,
        files: [],
        text: "Copied note",
      }),
    ).toBe("elements");

    expect(
      classifyBoardPaste({
        hasClipboardData: true,
        hasBoardMime: false,
        files: [],
        text: "External text",
      }),
    ).toBe("text");
  });

  it("returns text for plain text without board clipboard and none for whitespace-only", () => {
    expect(
      classifyBoardPaste({
        hasClipboardData: true,
        hasBoardMime: false,
        files: [],
        text: "Hello world",
      }),
    ).toBe("text");
    expect(
      classifyBoardPaste({
        hasClipboardData: true,
        hasBoardMime: false,
        files: [],
        text: "   \n  ",
      }),
    ).toBe("none");
  });
});
