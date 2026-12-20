import { Readable } from "node:stream";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestBucket, dropTestBucket } from "../db/testHelpers";

const BUCKET = createTestBucket("objects");
const { boardObjectPrefix, classifyObjectError, deleteObjectsByPrefix, ensureBucket, headObject, openObjectStream, putObjectStream, uploadObjectKey, UploadTooLargeError } = await import("./objectStore");

describe("upload object keys", () => {
  it("namespaces every upload under its board so a board delete can drop one prefix", () => {
    expect(uploadObjectKey("board-1", "file.png")).toBe("boards/board-1/file.png");
    expect(boardObjectPrefix("board-1")).toBe("boards/board-1/");
    expect(uploadObjectKey("board-1", "file.png").startsWith(boardObjectPrefix("board-1"))).toBe(true);
    expect(uploadObjectKey("board-2", "file.png").startsWith(boardObjectPrefix("board-1"))).toBe(false);
  });
});

describe("classifyObjectError", () => {
  it("maps missing objects to not_found and unsatisfiable ranges to invalid_range", () => {
    expect(classifyObjectError({ name: "NoSuchKey" })).toBe("not_found");
    expect(classifyObjectError({ name: "NotFound", $metadata: { httpStatusCode: 404 } })).toBe("not_found");
    expect(classifyObjectError({ name: "InvalidRange", $metadata: { httpStatusCode: 416 } })).toBe("invalid_range");
    expect(classifyObjectError({ $metadata: { httpStatusCode: 416 } })).toBe("invalid_range");
  });

  it("does not classify unrelated storage failures as a missing object", () => {
    expect(classifyObjectError({ name: "AccessDenied", $metadata: { httpStatusCode: 403 } })).toBeNull();
    expect(classifyObjectError({ name: "InternalError", $metadata: { httpStatusCode: 500 } })).toBeNull();
    expect(classifyObjectError(new Error("socket hang up"))).toBeNull();
    expect(classifyObjectError(null)).toBeNull();
  });
});

describe("object storage", () => {
  beforeAll(async () => {
    await ensureBucket();
  });

  afterAll(async () => {
    await dropTestBucket(BUCKET);
  });

  it("streams an object up, reads a byte range back, and deletes it by board prefix", async () => {
    const key = uploadObjectKey("board-stream", "clip.mp4");
    const bytes = Buffer.from("0123456789abcdef");
    const stored = await putObjectStream({
      key,
      body: Readable.from([bytes.subarray(0, 5), bytes.subarray(5)]),
      mime: "video/mp4",
      maxBytes: bytes.length,
    });
    expect(stored.size).toBe(bytes.length);

    const ranged = await openObjectStream(key, { range: "bytes=2-5" });
    expect(ranged.ok).toBe(true);
    if (!ranged.ok) return;
    expect(ranged.object.meta.contentRange).toBe(`bytes 2-5/${bytes.length}`);
    const chunks: Buffer[] = [];
    for await (const chunk of ranged.object.body) chunks.push(Buffer.from(chunk as Uint8Array));
    expect(Buffer.concat(chunks).toString()).toBe("2345");

    const missing = await openObjectStream("boards/board-stream/nope.mp4");
    expect(missing).toEqual({ ok: false, reason: "not_found" });

    const invalidRange = await openObjectStream(key, { range: "bytes=999-1000" });
    expect(invalidRange).toEqual({ ok: false, reason: "invalid_range" });

    expect(await headObject(key)).toMatchObject({ contentLength: bytes.length, contentType: "video/mp4" });
    expect(await deleteObjectsByPrefix(boardObjectPrefix("board-stream"))).toBe(1);
    expect(await headObject(key)).toBeNull();
  });

  it("aborts an oversized stream with UploadTooLargeError and leaves no object", async () => {
    const key = uploadObjectKey("board-big", "big.png");
    const body = Readable.from(Array.from({ length: 8 }, () => Buffer.alloc(1024, 1)));
    await expect(putObjectStream({ key, body, mime: "image/png", maxBytes: 2048 })).rejects.toBeInstanceOf(
      UploadTooLargeError,
    );
    expect(await headObject(key)).toBeNull();
  });
});
