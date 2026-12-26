import { UPLOAD_CHUNK_BYTES } from "@shared/constants";
import type { Upload, UploadKind } from "@shared/types";
import { ApiClientError, toApiError } from "./client";

export interface UploadMeta {
  kind: UploadKind;
  filename: string;
  durationMs?: number;
}

/** fraction is 0..1; called on every upload progress tick. */
export type UploadProgress = (fraction: number, loaded: number, total: number) => void;

const CHUNK_RETRY_DELAYS_MS = [500, 1500, 3000];

const MIME_BY_EXTENSION: Readonly<Record<string, string>> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
  mp3: "audio/mpeg",
  m4a: "audio/mp4",
  wav: "audio/wav",
  ogg: "audio/ogg",
  mp4: "video/mp4",
  webm: "video/webm",
  mov: "video/quicktime",
};

export class UploadCancelledError extends Error {
  constructor() {
    super("Upload cancelled.");
    this.name = "UploadCancelledError";
  }
}

export function isUploadCancelledError(error: unknown): boolean {
  return error instanceof UploadCancelledError || (error instanceof DOMException && error.name === "AbortError");
}

export function inferUploadMime(file: Blob, filename: string): string {
  const raw = file.type.trim();
  if (raw.length > 0) return raw;
  const ext = filename.split(".").pop()?.toLowerCase() ?? "";
  return MIME_BY_EXTENSION[ext] ?? "application/octet-stream";
}

function parseJsonBody(text: string): unknown {
  if (text.length === 0) return null;
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return null;
  }
}

function isRetryableStatus(status: number): boolean {
  return status === 0 || status === 408 || status === 429 || status >= 500;
}

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) return Promise.reject(new UploadCancelledError());
  return new Promise((resolve, reject) => {
    const timer = window.setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      window.clearTimeout(timer);
      reject(new UploadCancelledError());
    };
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

function uploadSingle(
  boardId: string,
  file: Blob,
  meta: UploadMeta,
  onProgress?: UploadProgress,
  signal?: AbortSignal,
): Promise<Upload> {
  if (signal?.aborted) return Promise.reject(new UploadCancelledError());

  const mime = inferUploadMime(file, meta.filename);
  const payload = file.type.trim().length > 0 ? file : file.slice(0, file.size, mime);

  const form = new FormData();
  form.append("file", payload, meta.filename);
  form.append("kind", meta.kind);
  if (meta.durationMs !== undefined && Number.isFinite(meta.durationMs)) {
    form.append("durationMs", String(Math.max(0, Math.round(meta.durationMs))));
  }

  return new Promise<Upload>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("POST", `/api/boards/${encodeURIComponent(boardId)}/uploads`, true);
    xhr.withCredentials = true;
    xhr.setRequestHeader("Accept", "application/json");

    const onAbortSignal = () => xhr.abort();
    const cleanup = () => signal?.removeEventListener("abort", onAbortSignal);
    signal?.addEventListener("abort", onAbortSignal, { once: true });

    if (onProgress) {
      xhr.upload.addEventListener("progress", (event) => {
        const total = event.lengthComputable ? event.total : file.size;
        onProgress(total > 0 ? event.loaded / total : 0, event.loaded, total);
      });
    }

    xhr.addEventListener("load", () => {
      cleanup();
      const body = parseJsonBody(xhr.responseText);
      if (xhr.status >= 200 && xhr.status < 300) {
        const upload = (body as { upload?: Upload } | null)?.upload;
        if (upload) resolve(upload);
        else reject(new ApiClientError(xhr.status, "internal_error", "Malformed upload response"));
        return;
      }
      reject(toApiError(xhr.status, body));
    });

    xhr.addEventListener("error", () => {
      cleanup();
      reject(new ApiClientError(0, "internal_error", "Upload failed. Check your connection."));
    });
    xhr.addEventListener("abort", () => {
      cleanup();
      reject(new UploadCancelledError());
    });

    xhr.send(form);
  });
}

function uploadPartXhr(
  boardId: string,
  sessionId: string,
  partNumber: number,
  chunk: Blob,
  onChunkProgress: (loaded: number) => void,
  signal?: AbortSignal,
): Promise<void> {
  if (signal?.aborted) return Promise.reject(new UploadCancelledError());

  return new Promise<void>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open(
      "PUT",
      `/api/boards/${encodeURIComponent(boardId)}/uploads/multipart/${encodeURIComponent(sessionId)}/parts/${partNumber}`,
      true,
    );
    xhr.withCredentials = true;
    xhr.setRequestHeader("Accept", "application/json");
    xhr.setRequestHeader("Content-Type", "application/octet-stream");

    const onAbortSignal = () => xhr.abort();
    const cleanup = () => signal?.removeEventListener("abort", onAbortSignal);
    signal?.addEventListener("abort", onAbortSignal, { once: true });

    xhr.upload.addEventListener("progress", (event) => {
      onChunkProgress(Math.min(chunk.size, event.loaded));
    });

    xhr.addEventListener("load", () => {
      cleanup();
      if (xhr.status >= 200 && xhr.status < 300) {
        onChunkProgress(chunk.size);
        resolve();
        return;
      }
      reject(toApiError(xhr.status, parseJsonBody(xhr.responseText)));
    });

    xhr.addEventListener("error", () => {
      cleanup();
      reject(new ApiClientError(0, "internal_error", "Upload failed. Check your connection."));
    });
    xhr.addEventListener("abort", () => {
      cleanup();
      reject(new UploadCancelledError());
    });

    xhr.send(chunk);
  });
}

async function uploadPartWithRetry(
  boardId: string,
  sessionId: string,
  partNumber: number,
  chunk: Blob,
  onChunkProgress: (loaded: number) => void,
  signal?: AbortSignal,
): Promise<void> {
  let attempt = 0;
  for (;;) {
    try {
      await uploadPartXhr(boardId, sessionId, partNumber, chunk, onChunkProgress, signal);
      return;
    } catch (error) {
      if (isUploadCancelledError(error) || signal?.aborted) throw new UploadCancelledError();
      const delay = CHUNK_RETRY_DELAYS_MS[attempt];
      const retryable = error instanceof ApiClientError && isRetryableStatus(error.status);
      if (!retryable || delay === undefined) throw error;
      attempt += 1;
      onChunkProgress(0);
      await sleep(delay, signal);
    }
  }
}

async function jsonPost<T>(path: string, body: unknown, signal?: AbortSignal): Promise<T> {
  const res = await fetch(`/api${path}`, {
    method: "POST",
    credentials: "include",
    headers: { Accept: "application/json", "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal,
  });
  const parsed = parseJsonBody(await res.text());
  if (!res.ok) throw toApiError(res.status, parsed);
  return parsed as T;
}

async function uploadChunked(
  boardId: string,
  file: Blob,
  meta: UploadMeta,
  onProgress?: UploadProgress,
  signal?: AbortSignal,
): Promise<Upload> {
  if (signal?.aborted) throw new UploadCancelledError();

  const durationMs =
    meta.durationMs !== undefined && Number.isFinite(meta.durationMs)
      ? Math.max(0, Math.round(meta.durationMs))
      : null;

  const init = await jsonPost<{ sessionId: string; chunkBytes: number }>(
    `/boards/${encodeURIComponent(boardId)}/uploads/multipart`,
    {
      filename: meta.filename,
      mime: inferUploadMime(file, meta.filename),
      kind: meta.kind,
      size: file.size,
      durationMs,
    },
    signal,
  );

  const chunkBytes = Math.max(UPLOAD_CHUNK_BYTES, init.chunkBytes || UPLOAD_CHUNK_BYTES);
  let settled = false;

  try {
    let offset = 0;
    let partNumber = 1;
    while (offset < file.size) {
      if (signal?.aborted) throw new UploadCancelledError();
      const end = Math.min(offset + chunkBytes, file.size);
      const chunk = file.slice(offset, end);
      const baseOffset = offset;
      await uploadPartWithRetry(
        boardId,
        init.sessionId,
        partNumber,
        chunk,
        (chunkLoaded) => {
          if (!onProgress) return;
          const loaded = Math.min(file.size, baseOffset + chunkLoaded);
          onProgress(file.size > 0 ? loaded / file.size : 0, loaded, file.size);
        },
        signal,
      );
      offset = end;
      partNumber += 1;
    }

    const completed = await jsonPost<{ upload?: Upload }>(
      `/boards/${encodeURIComponent(boardId)}/uploads/multipart/${encodeURIComponent(init.sessionId)}/complete`,
      {},
      signal,
    );
    if (!completed.upload) {
      throw new ApiClientError(500, "internal_error", "Malformed upload response");
    }
    settled = true;
    return completed.upload;
  } catch (error) {
    if (!settled) {
      void fetch(
        `/api/boards/${encodeURIComponent(boardId)}/uploads/multipart/${encodeURIComponent(init.sessionId)}`,
        { method: "DELETE", credentials: "include" },
      ).catch(() => undefined);
    }
    if (isUploadCancelledError(error)) throw new UploadCancelledError();
    throw error;
  }
}

/**
 * Multipart upload through XHR (fetch has no upload progress). Files larger than 5 MB go through
 * sequential 5 MB S3 multipart chunks with per-chunk retry so slow connections do not hit proxy
 * request timeouts.
 */
export function uploadFile(
  boardId: string,
  file: Blob,
  meta: UploadMeta,
  onProgress?: UploadProgress,
  signal?: AbortSignal,
): Promise<Upload> {
  if (file.size > UPLOAD_CHUNK_BYTES) {
    return uploadChunked(boardId, file, meta, onProgress, signal);
  }
  return uploadSingle(boardId, file, meta, onProgress, signal);
}
