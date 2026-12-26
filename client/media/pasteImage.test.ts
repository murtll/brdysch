import { describe, expect, it, vi } from "vitest";
import {
  PASTED_IMAGE_MAX_SIDE,
  clipboardImageFilename,
  clipboardImageFiles,
  isPasteableImageMime,
  pasteImagesIntoBoard,
  pastedImageAlt,
  pastedImageSize,
} from "./pasteImage";

function imageFile(name: string, type = "image/png"): File {
  return new File([new Uint8Array([1, 2, 3])], name, { type });
}

describe("clipboardImageFiles", () => {
  it("collects image items and skips non-image files", () => {
    const shot = imageFile("shot.png");
    const text = new File(["hello"], "note.txt", { type: "text/plain" });
    const pdf = new File(["%PDF"], "doc.pdf", { type: "application/pdf" });
    const files = clipboardImageFiles({
      items: [
        { kind: "string", getAsFile: () => null },
        { kind: "file", getAsFile: () => text },
        { kind: "file", getAsFile: () => shot },
        { kind: "file", getAsFile: () => pdf },
      ],
    });
    expect(files).toEqual([shot]);
  });

  it("falls back to `files` when no item yields a file", () => {
    const shot = imageFile("shot.jpg", "image/jpeg");
    expect(clipboardImageFiles({ files: [shot], items: [] })).toEqual([shot]);
  });

  it("deduplicates the same file exposed by both items and files", () => {
    const shot = imageFile("shot.png");
    const files = clipboardImageFiles({
      items: [{ kind: "file", getAsFile: () => shot }],
      files: [shot],
    });
    expect(files).toEqual([shot]);
  });

  it("accepts only the image types the upload allowlist supports", () => {
    expect(isPasteableImageMime("image/png")).toBe(true);
    expect(isPasteableImageMime("image/jpeg")).toBe(true);
    expect(isPasteableImageMime("image/gif")).toBe(true);
    expect(isPasteableImageMime("image/webp")).toBe(true);
    expect(isPasteableImageMime("image/svg+xml")).toBe(false);
    expect(isPasteableImageMime("text/plain")).toBe(false);
  });
});

describe("pastedImageSize", () => {
  it("keeps the natural size for small screenshots", () => {
    expect(pastedImageSize(300, 200)).toEqual({ w: 300, h: 200 });
  });

  it("caps the longest side while preserving the aspect ratio", () => {
    const wide = pastedImageSize(2560, 1440);
    expect(Math.max(wide.w, wide.h)).toBe(PASTED_IMAGE_MAX_SIDE);
    expect(wide.w / wide.h).toBeCloseTo(2560 / 1440, 2);

    const tall = pastedImageSize(1000, 2000);
    expect(Math.max(tall.w, tall.h)).toBe(PASTED_IMAGE_MAX_SIDE);
    expect(tall.w / tall.h).toBeCloseTo(0.5, 2);
  });

  it("falls back to the default image size when dimensions are missing", () => {
    expect(pastedImageSize(0, 0)).toEqual({ w: 320, h: 240 });
    expect(pastedImageSize(Number.NaN, 100)).toEqual({ w: 320, h: 240 });
  });

  it("scales tiny images up to the minimum while keeping the aspect ratio", () => {
    const size = pastedImageSize(5, 10);
    expect(size).toEqual({ w: 40, h: 80 });
    expect(Math.min(size.w, size.h)).toBeGreaterThanOrEqual(40);
  });
});

describe("clipboard image metadata", () => {
  it("builds a filename from the extension when the clipboard has no name", () => {
    expect(clipboardImageFilename(imageFile("", "image/jpeg"))).toBe("pasted.jpg");
    expect(clipboardImageFilename(imageFile("capture.png"))).toBe("capture.png");
  });

  it("uses a readable alt text and ignores generic clipboard names", () => {
    expect(pastedImageAlt(imageFile("screenshot.png"))).toBe("Pasted image");
    expect(pastedImageAlt(imageFile("pasted.png"))).toBe("Pasted image");
    expect(pastedImageAlt(imageFile("diagram.png"))).toBe("diagram.png");
  });
});

describe("pasteImagesIntoBoard", () => {
  it("uploads each image and centres it on the cursor, cascading extra images", async () => {
    const created: unknown[] = [];
    const upload = vi.fn(async (_boardId: string, file: File) => ({
      id: `u-${file.name}`,
      url: `/uploads/${file.name}`,
    }));

    const ids = await pasteImagesIntoBoard({
      boardId: "b1",
      files: [imageFile("one.png"), imageFile("two.png")],
      world: { x: 1000, y: 800 },
      measure: async () => ({ w: 400, h: 200 }),
      upload,
      create: (image) => {
        created.push(image);
        return `el-${created.length}`;
      },
    });

    expect(ids).toEqual(["el-1", "el-2"]);
    expect(upload).toHaveBeenCalledTimes(2);
    expect(created).toEqual([
      {
        x: 800,
        y: 700,
        w: 400,
        h: 200,
        uploadId: "u-one.png",
        url: "/uploads/one.png",
        naturalW: 400,
        naturalH: 200,
        alt: "one.png",
      },
      {
        x: 824,
        y: 724,
        w: 400,
        h: 200,
        uploadId: "u-two.png",
        url: "/uploads/two.png",
        naturalW: 400,
        naturalH: 200,
        alt: "two.png",
      },
    ]);
  });

  it("reports a failed upload and still pastes the remaining images", async () => {
    const errors: string[] = [];
    const upload = vi.fn(async (_boardId: string, file: File) => {
      if (file.name === "bad.png") throw new Error("Upload failed. Check your connection.");
      return { id: "u-ok", url: "/uploads/ok.png" };
    });

    const ids = await pasteImagesIntoBoard({
      boardId: "b1",
      files: [imageFile("bad.png"), imageFile("good.png")],
      world: { x: 0, y: 0 },
      measure: async () => ({ w: 200, h: 100 }),
      upload,
      create: (image) => (image.uploadId === "u-ok" ? "el-ok" : ""),
      onError: (message) => errors.push(message),
    });

    expect(ids).toEqual(["el-ok"]);
    expect(errors).toEqual(["Upload failed. Check your connection."]);
  });

  it("spawns sized placeholders before upload resolves, reports progress, and clears placeholders on completion or failure", async () => {
    const events: string[] = [];
    let resolveUpload!: (v: { id: string; url: string }) => void;

    const promise = pasteImagesIntoBoard({
      boardId: "b1",
      files: [imageFile("shot.png"), imageFile("fail.png")],
      world: { x: 500, y: 400 },
      measure: async () => ({ w: 400, h: 200 }),
      onPlaceholderStart: (ph) => {
        events.push(`start:${ph.label}:${ph.w}x${ph.h}@${ph.x},${ph.y}`);
      },
      onPlaceholderProgress: (_id, fraction) => {
        events.push(`progress:${Math.round(fraction * 100)}`);
      },
      onPlaceholderEnd: (id) => {
        events.push(`end:${id.startsWith("upload-")}`);
      },
      upload: async (_boardId, file, _filename, onProgress) => {
        events.push(`upload:${file.name}`);
        if (file.name === "shot.png") {
          return await new Promise((resolve) => {
            resolveUpload = resolve;
          });
        }
        onProgress?.(0.5);
        throw new Error("Network error");
      },
      create: (img) => `el-${img.uploadId}`,
      onError: (msg) => events.push(`error:${msg}`),
    });

    // Both placeholders appear immediately after measure, before upload finishes.
    await new Promise((r) => setTimeout(r, 0));
    expect(events[0]).toBe("start:shot.png:400x200@300,300");
    expect(events[1]).toBe("start:fail.png:400x200@324,324");
    expect(events[2]).toBe("upload:shot.png");

    resolveUpload({ id: "u1", url: "/uploads/u1.png" });
    const ids = await promise;
    expect(ids).toEqual(["el-u1"]);
    expect(events).toContain("end:true");
    expect(events).toContain("progress:50");
    expect(events).toContain("error:Network error");
  });
});
