import { MAX_UPLOAD_BYTES } from "@shared/constants";
import type { ApiErrorCode, Id, Upload, UploadKind } from "@shared/types";
import { uploadFile } from "@/api/uploads";

export class MediaUploadError extends Error {
  readonly code: ApiErrorCode;

  constructor(code: ApiErrorCode, message: string) {
    super(message);
    this.name = "MediaUploadError";
    this.code = code;
  }
}

export interface MediaUploadMeta {
  kind: UploadKind;
  filename: string;
  durationMs?: number;
  /** 0..1 while the bytes stream to the server. */
  onProgress?: (fraction: number, loaded: number, total: number) => void;
  signal?: AbortSignal;
}

const METADATA_TIMEOUT_MS = 5000;

export function uploadErrorMessage(error: unknown): string {
  if (error instanceof MediaUploadError) {
    if (error.code === "upload_too_large") return "File is larger than 200 MB";
    if (error.code === "unsupported_media_type") return "That file type is not supported";
    return error.message;
  }
  if (error instanceof Error && error.message.length > 0) return error.message;
  return "Upload failed";
}

export async function uploadMedia(boardId: Id, blob: Blob, meta: MediaUploadMeta): Promise<Upload> {
  if (blob.size > MAX_UPLOAD_BYTES) {
    throw new MediaUploadError("upload_too_large", "File is larger than 200 MB");
  }
  if (blob.size === 0) {
    throw new MediaUploadError("validation_error", "File is empty");
  }
  const { onProgress, signal, ...rest } = meta;
  return uploadFile(boardId, blob, rest, onProgress, signal);
}

// Duration comes from the browser; the server never transcodes or probes media.
export function measureMediaDuration(blob: Blob, kind: "audio" | "video"): Promise<number> {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(blob);
    const media = document.createElement(kind);
    let settled = false;
    const finish = (durationMs: number) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      media.onloadedmetadata = null;
      media.onerror = null;
      media.removeAttribute("src");
      URL.revokeObjectURL(url);
      resolve(durationMs);
    };
    const timer = window.setTimeout(() => finish(0), METADATA_TIMEOUT_MS);
    media.preload = "metadata";
    media.onloadedmetadata = () =>
      finish(Number.isFinite(media.duration) ? Math.round(media.duration * 1000) : 0);
    media.onerror = () => finish(0);
    media.src = url;
  });
}

export function measureImageSize(blob: Blob): Promise<{ w: number; h: number }> {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(blob);
    const image = new Image();
    let settled = false;
    const finish = (size: { w: number; h: number }) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      image.onload = null;
      image.onerror = null;
      URL.revokeObjectURL(url);
      resolve(size);
    };
    const timer = window.setTimeout(() => finish({ w: 0, h: 0 }), METADATA_TIMEOUT_MS);
    image.onload = () => finish({ w: image.naturalWidth || 0, h: image.naturalHeight || 0 });
    image.onerror = () => finish({ w: 0, h: 0 });
    image.src = url;
  });
}
