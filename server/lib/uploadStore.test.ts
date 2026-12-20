import { describe, expect, it } from "vitest";
import { ApiError } from "./errors";
import { prepareUpload } from "./uploadStore";

const UUID_EXT = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.[a-z0-9]+$/;

describe("prepareUpload", () => {
  it("takes the extension from the mime allowlist, not the client filename", () => {
    const prepared = prepareUpload({ mime: "video/mp4", filename: "../../x.mp4" });
    expect(prepared.filename).toMatch(UUID_EXT);
    expect(prepared.filename.endsWith(".mp4")).toBe(true);
    expect(prepared.filename).not.toContain("x");
    expect(prepared.originalName).toBe("x.mp4");
    expect(prepared.kind).toBe("video");
  });

  it("rejects a mime outside the allowlist with unsupported_media_type", () => {
    expect(() => prepareUpload({ mime: "application/x-msdownload", filename: "tool.exe" })).toThrow(ApiError);
    try {
      prepareUpload({ mime: "application/x-msdownload", filename: "tool.exe" });
    } catch (error) {
      expect((error as ApiError).code).toBe("unsupported_media_type");
    }
  });

  it("still yields <uuid>.<ext> for an empty filename", () => {
    const prepared = prepareUpload({ mime: "image/png", filename: "" });
    expect(prepared.filename).toMatch(UUID_EXT);
    expect(prepared.filename.endsWith(".png")).toBe(true);
    expect(prepared.originalName).toBe("file");
    expect(prepareUpload({ mime: "image/png", filename: "" }).filename).not.toBe(prepared.filename);
  });

  it("rejects a declared kind that disagrees with the mime", () => {
    expect(() => prepareUpload({ mime: "audio/mpeg", filename: "a.mp3", kind: "image" })).toThrow(
      "kind image does not match audio/mpeg",
    );
  });
});
