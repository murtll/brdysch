import type { UploadKind } from "../../shared/types";
import { ApiError } from "./errors";
import { newId } from "./ids";

const ALLOWED_MIME: Readonly<Record<UploadKind, readonly string[]>> = {
  image: ["image/png", "image/jpeg", "image/gif", "image/webp"],
  audio: ["audio/mpeg", "audio/mp4", "audio/wav", "audio/webm", "audio/ogg"],
  video: ["video/mp4", "video/webm", "video/quicktime"],
};

const EXTENSION_BY_MIME: Readonly<Record<string, string>> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/gif": "gif",
  "image/webp": "webp",
  "audio/mpeg": "mp3",
  "audio/mp4": "m4a",
  "audio/wav": "wav",
  "audio/webm": "webm",
  "audio/ogg": "ogg",
  "video/mp4": "mp4",
  "video/webm": "webm",
  "video/quicktime": "mov",
};

export function isUploadKind(value: unknown): value is UploadKind {
  return value === "image" || value === "audio" || value === "video";
}

function kindForMime(mime: string): UploadKind | null {
  for (const kind of ["image", "audio", "video"] as const) {
    if (ALLOWED_MIME[kind].includes(mime)) return kind;
  }
  return null;
}

export interface PreparedUpload {
  filename: string;
  originalName: string;
  mime: string;
  kind: UploadKind;
}

/**
 * Stored names are `<uuid>.<ext>`; the extension comes from the mime allowlist, never the client filename.
 * `kind` is optional so callers can assert the client-declared kind matches the mime.
 */
export function prepareUpload(input: { mime: string; filename: string; kind?: UploadKind }): PreparedUpload {
  const mime = input.mime.toLowerCase().split(";")[0]?.trim() ?? "";
  const kind = kindForMime(mime);
  if (kind === null) {
    throw new ApiError("unsupported_media_type", `Unsupported media type: ${input.mime || "unknown"}`);
  }
  if (input.kind !== undefined && input.kind !== kind) {
    throw new ApiError("validation_error", `kind ${input.kind} does not match ${mime}`);
  }
  return {
    filename: `${newId()}.${EXTENSION_BY_MIME[mime]}`,
    originalName: input.filename.split(/[\\/]/).pop()?.trim().slice(0, 200) || "file",
    mime,
    kind,
  };
}
