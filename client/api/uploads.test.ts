import { UPLOAD_CHUNK_BYTES } from "@shared/constants";
import type { Upload } from "@shared/types";
import { afterEach, describe, expect, it, vi } from "vitest";
import { inferUploadMime, uploadFile } from "./uploads";

describe("inferUploadMime", () => {
  it("keeps browser-provided mime and infers missing mime from extension", () => {
    expect(inferUploadMime(new Blob(["a"], { type: "video/webm" }), "clip.mp4")).toBe("video/webm");
    expect(inferUploadMime(new Blob(["a"]), "clip.MOV")).toBe("video/quicktime");
    expect(inferUploadMime(new Blob(["a"]), "lesson.mp4")).toBe("video/mp4");
    expect(inferUploadMime(new Blob(["a"]), "unknown.bin")).toBe("application/octet-stream");
  });
});

describe("uploadFile", () => {
  const origWindow = globalThis.window;
  const origXhr = globalThis.XMLHttpRequest;
  const origFetch = globalThis.fetch;

  afterEach(() => {
    globalThis.window = origWindow;
    globalThis.XMLHttpRequest = origXhr;
    globalThis.fetch = origFetch;
    vi.restoreAllMocks();
  });

  it("uploads >5 MB files in sequential chunks and retries a transient 504 chunk failure", async () => {
    const uploadRecord: Upload = {
      id: "up-1",
      boardId: "b1",
      url: "/uploads/clip.mp4",
      filename: "clip.mp4",
      originalName: "lesson.mp4",
      mime: "video/mp4",
      size: UPLOAD_CHUNK_BYTES + 1024,
      kind: "video",
      durationMs: 125_000,
      createdAt: 1,
    };

    const requests: { method: string; url: string; size?: number }[] = [];
    let part1Attempts = 0;

    globalThis.window = globalThis as unknown as Window & typeof globalThis;

    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      requests.push({ method: init?.method ?? "GET", url });
      if (url.endsWith("/uploads/multipart")) {
        return new Response(JSON.stringify({ sessionId: "sess-1", chunkBytes: UPLOAD_CHUNK_BYTES }), { status: 201 });
      }
      if (url.endsWith("/uploads/multipart/sess-1/complete")) {
        return new Response(JSON.stringify({ upload: uploadRecord }), { status: 201 });
      }
      throw new Error(`Unexpected fetch: ${url}`);
    }) as typeof fetch;

    class FakeXhr {
      status = 0;
      responseText = "";
      withCredentials = false;
      private method = "";
      private url = "";
      private listeners = new Map<string, ((event: unknown) => void)[]>();
      upload = {
        addEventListener: (event: string, fn: (e: unknown) => void) => {
          const list = this.listeners.get(`upload:${event}`) ?? [];
          list.push(fn);
          this.listeners.set(`upload:${event}`, list);
        },
      };
      addEventListener(event: string, fn: (e: unknown) => void) {
        const list = this.listeners.get(event) ?? [];
        list.push(fn);
        this.listeners.set(event, list);
      }
      open(method: string, url: string) {
        this.method = method;
        this.url = url;
      }
      setRequestHeader() {}
      abort() {}
      send(body: Blob) {
        requests.push({ method: this.method, url: this.url, size: body.size });
        queueMicrotask(() => {
          for (const fn of this.listeners.get("upload:progress") ?? []) {
            fn({ lengthComputable: true, loaded: body.size, total: body.size });
          }
          if (this.url.endsWith("/parts/1")) {
            part1Attempts += 1;
            if (part1Attempts === 1) {
              this.status = 504;
              this.responseText = "Gateway Timeout";
              for (const fn of this.listeners.get("load") ?? []) fn({});
              return;
            }
          }
          this.status = 200;
          this.responseText = JSON.stringify({ partNumber: 1, etag: '"e"', size: body.size });
          for (const fn of this.listeners.get("load") ?? []) fn({});
        });
      }
    }
    globalThis.XMLHttpRequest = FakeXhr as unknown as typeof XMLHttpRequest;

    const blob = new Blob([new Uint8Array(UPLOAD_CHUNK_BYTES + 1024)]);
    const ticks: number[] = [];
    const result = await uploadFile(
      "b1",
      blob,
      { kind: "video", filename: "lesson.mp4", durationMs: 125_000 },
      (fraction) => ticks.push(fraction),
    );

    expect(result).toEqual(uploadRecord);
    expect(part1Attempts).toBe(2);
    expect(requests.map((r) => `${r.method} ${r.url}`)).toEqual([
      "POST /api/boards/b1/uploads/multipart",
      "PUT /api/boards/b1/uploads/multipart/sess-1/parts/1",
      "PUT /api/boards/b1/uploads/multipart/sess-1/parts/1",
      "PUT /api/boards/b1/uploads/multipart/sess-1/parts/2",
      "POST /api/boards/b1/uploads/multipart/sess-1/complete",
    ]);
    expect(ticks[ticks.length - 1]).toBe(1);
  });
});
