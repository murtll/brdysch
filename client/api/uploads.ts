import type { Upload, UploadKind } from "@shared/types";
import { ApiClientError, toApiError } from "./client";

export interface UploadMeta {
  kind: UploadKind;
  filename: string;
  durationMs?: number;
}

/** fraction is 0..1; called on every upload progress tick. */
export type UploadProgress = (fraction: number, loaded: number, total: number) => void;

/**
 * Multipart upload through XHR (fetch has no upload progress). `filename` is only metadata:
 * the server derives the stored extension from the mime allowlist.
 */
export function uploadFile(
  boardId: string,
  file: Blob,
  meta: UploadMeta,
  onProgress?: UploadProgress,
): Promise<Upload> {
  const form = new FormData();
  form.append("file", file, meta.filename);
  form.append("kind", meta.kind);
  if (meta.durationMs !== undefined && Number.isFinite(meta.durationMs)) {
    form.append("durationMs", String(Math.max(0, Math.round(meta.durationMs))));
  }

  return new Promise<Upload>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("POST", `/api/boards/${encodeURIComponent(boardId)}/uploads`, true);
    xhr.withCredentials = true;
    xhr.setRequestHeader("Accept", "application/json");

    if (onProgress) {
      xhr.upload.addEventListener("progress", (event) => {
        const total = event.lengthComputable ? event.total : file.size;
        onProgress(total > 0 ? event.loaded / total : 0, event.loaded, total);
      });
    }

    xhr.addEventListener("load", () => {
      let body: unknown = null;
      if (xhr.responseText.length > 0) {
        try {
          body = JSON.parse(xhr.responseText) as unknown;
        } catch {
          body = null;
        }
      }
      if (xhr.status >= 200 && xhr.status < 300) {
        const upload = (body as { upload?: Upload } | null)?.upload;
        if (upload) resolve(upload);
        else reject(new ApiClientError(xhr.status, "internal_error", "Malformed upload response"));
        return;
      }
      reject(toApiError(xhr.status, body));
    });

    xhr.addEventListener("error", () => {
      reject(new ApiClientError(0, "internal_error", "Upload failed. Check your connection."));
    });
    xhr.addEventListener("abort", () => {
      reject(new ApiClientError(0, "internal_error", "Upload cancelled."));
    });

    xhr.send(form);
  });
}
