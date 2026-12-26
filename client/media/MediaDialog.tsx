import { useEffect, useRef, useState } from "react";
import { X } from "lucide-react";
import { screenToWorld, type Vec2 } from "@shared/canvas";
import { MAX_UPLOAD_BYTES } from "@shared/constants";
import { DEFAULT_SIZE } from "@shared/elements";
import { can } from "@shared/permissions";
import type { Id, Upload, UploadKind } from "@shared/types";
import { formatDuration } from "@shared/widgets";
import { isUploadCancelledError } from "@/api/uploads";
import { pastedImageSize } from "@/media/pasteImage";
import { measureImageSize, measureMediaDuration, uploadErrorMessage, uploadMedia } from "@/media/uploadMedia";
import { useMediaRecorder } from "@/media/useMediaRecorder";
import { useBoardStore } from "@/store/boardStore";
import { useUiStore } from "@/store/uiStore";
import { useUploadPlaceholderStore } from "@/store/uploadPlaceholderStore";
import { useViewportStore, viewportCenter } from "@/store/viewportStore";

const ACCEPT: Record<UploadKind, string> = {
  image: "image/png,image/jpeg,image/gif,image/webp",
  audio: "audio/mpeg,audio/mp4,audio/wav,audio/webm,audio/ogg",
  video: "video/mp4,video/webm,video/quicktime",
};

const ACCEPT_LABEL: Record<UploadKind, string> = {
  image: "PNG, JPEG, GIF or WebP",
  audio: "MP3, MP4, WAV, WebM or OGG",
  video: "MP4, WebM or MOV",
};

const KIND_LABEL: Record<UploadKind, string> = {
  image: "image",
  audio: "audio",
  video: "video",
};

function titleFor(kind: UploadKind, mode: "upload" | "record"): string {
  if (mode === "record") return kind === "audio" ? "Record audio" : "Record webcam";
  return `Add ${KIND_LABEL[kind]}`;
}

function recordingFilename(kind: "audio" | "video", mimeType: string): string {
  const extension = mimeType.includes("mp4") ? (kind === "audio" ? "m4a" : "mp4") : "webm";
  return `recording.${extension}`;
}

function centreWorldPoint(): Vec2 {
  const viewport = useViewportStore.getState();
  const center = viewportCenter();
  return screenToWorld(viewport, center.x, center.y);
}

function progressLabel(progress: number | null): string {
  if (progress === null) return "Preparing…";
  if (progress >= 1) return "Finalizing…";
  return `Uploading ${Math.round(progress * 100)}%`;
}

export function MediaDialog() {
  const dialog = useUiStore((state) => state.mediaDialog);
  if (dialog === null) return null;
  return (
    <MediaDialogPanel
      key={`${dialog.kind}:${dialog.mode}:${dialog.replaceId ?? ""}`}
      kind={dialog.kind}
      mode={dialog.kind === "image" ? "upload" : dialog.mode}
      replaceId={dialog.replaceId}
    />
  );
}

function MediaDialogPanel({
  kind,
  mode,
  replaceId,
}: {
  kind: UploadKind;
  mode: "upload" | "record";
  replaceId?: Id;
}) {
  const close = useUiStore((state) => state.closeMediaDialog);
  const pushToast = useUiStore((state) => state.pushToast);
  const openMediaDialog = useUiStore((state) => state.openMediaDialog);
  const boardId = useBoardStore((state) => state.boardId);
  const role = useBoardStore((state) => state.role);
  const recorder = useMediaRecorder();
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<number | null>(null);
  const [errorText, setErrorText] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const previewRef = useRef<HTMLVideoElement | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  const allowed =
    boardId !== null &&
    role !== null &&
    can(role, "upload:create") &&
    can(role, replaceId ? "element:update" : "element:create");

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
      abortRef.current = null;
    };
  }, []);

  useEffect(() => {
    if (recorder.error === "permission") {
      pushToast(kind === "audio" ? "Microphone access denied" : "Camera access denied", "error");
    } else if (recorder.error === "unsupported") {
      pushToast("Recording is not supported in this browser", "error");
    }
  }, [recorder.error, kind, pushToast]);

  useEffect(() => {
    const node = previewRef.current;
    if (!node) return;
    node.srcObject = recorder.stream;
    if (recorder.stream) void node.play().catch(() => undefined);
  }, [recorder.stream]);

  const applyUpload = async (
    upload: Upload,
    title: string,
    durationMs: number,
    size: { w: number; h: number } | null,
    source: "upload" | "recording",
  ) => {
    const store = useBoardStore.getState();
    if (replaceId) {
      const target = store.elements[replaceId];
      if (target && target.kind === kind) {
        if (store.connection !== "online") {
          throw new Error("Reconnecting to the board. Try replacing again in a moment.");
        }
        if (kind === "image") {
          store.patchElement(replaceId, {
            data: {
              uploadId: upload.id,
              url: upload.url,
              naturalW: size?.w ?? 0,
              naturalH: size?.h ?? 0,
              alt: title,
            },
            ...(size && size.w > 0 ? { h: (target.w * size.h) / size.w } : {}),
          });
        } else {
          store.patchElement(replaceId, {
            data: { uploadId: upload.id, url: upload.url, title, durationMs, source },
          });
        }
        return;
      }
    }
    const seed =
      kind === "image"
        ? {
            uploadId: upload.id,
            url: upload.url,
            naturalW: size?.w ?? 0,
            naturalH: size?.h ?? 0,
            alt: title,
          }
        : { uploadId: upload.id, url: upload.url, title, durationMs, source };
    await store.createElementViaApi(kind, centreWorldPoint(), seed);
  };

  const failUpload = (error: unknown) => {
    if (isUploadCancelledError(error)) return;
    const message = uploadErrorMessage(error);
    setErrorText(message);
    pushToast(message, "error");
  };

  const processFile = async (file: File) => {
    if (busy || boardId === null || !allowed) return;
    if (file.size > MAX_UPLOAD_BYTES) {
      const message = "File is larger than 200 MB";
      setErrorText(message);
      pushToast(message, "error");
      return;
    }
    setErrorText(null);
    if (kind === "image" && !replaceId) {
      setBusy(true);
      const measured = await measureImageSize(file);
      const naturalW = measured.w > 0 ? measured.w : DEFAULT_SIZE.image.w;
      const naturalH = measured.h > 0 ? measured.h : DEFAULT_SIZE.image.h;
      const box = pastedImageSize(naturalW, naturalH);
      const center = centreWorldPoint();
      const x = center.x - box.w / 2;
      const y = center.y - box.h / 2;
      const placeholderId = `upload-${crypto.randomUUID()}`;
      const previewUrl = typeof URL.createObjectURL === "function" ? URL.createObjectURL(file) : undefined;
      useUploadPlaceholderStore.getState().add({
        id: placeholderId,
        x,
        y,
        w: box.w,
        h: box.h,
        progress: 0,
        label: file.name || "Image",
        previewUrl,
      });
      close();
      try {
        const upload = await uploadMedia(boardId, file, {
          kind: "image",
          filename: file.name,
          onProgress: (fraction) => useUploadPlaceholderStore.getState().setProgress(placeholderId, fraction),
        });
        const store = useBoardStore.getState();
        if (store.boardId === boardId && store.status === "ready") {
          const id = await store.createElementViaApi(
            "image",
            { x, y },
            {
              uploadId: upload.id,
              url: upload.url,
              naturalW,
              naturalH,
              alt: upload.originalName,
            },
            { w: box.w, h: box.h },
          );
          if (id !== "") store.setSelection([id]);
        }
      } catch (error) {
        pushToast(uploadErrorMessage(error), "error");
      } finally {
        useUploadPlaceholderStore.getState().remove(placeholderId);
        if (previewUrl) URL.revokeObjectURL(previewUrl);
      }
      return;
    }
    const controller = new AbortController();
    abortRef.current = controller;
    setBusy(true);
    setProgress(null);
    const onProgress = (fraction: number) => setProgress(fraction);
    try {
      const size = kind === "image" ? await measureImageSize(file) : null;
      const durationMs = kind === "image" ? 0 : await measureMediaDuration(file, kind);
      if (controller.signal.aborted) return;
      setProgress(0);
      const upload = await uploadMedia(boardId, file, {
        kind,
        filename: file.name,
        durationMs: kind === "image" ? undefined : durationMs,
        onProgress,
        signal: controller.signal,
      });
      await applyUpload(upload, upload.originalName, durationMs, size, "upload");
      close();
    } catch (error) {
      failUpload(error);
    } finally {
      if (abortRef.current === controller) abortRef.current = null;
      setBusy(false);
      setProgress(null);
    }
  };

  const processRecording = async () => {
    if (busy || boardId === null) return;
    const result = await recorder.stop();
    if (!result) return;
    const controller = new AbortController();
    abortRef.current = controller;
    setErrorText(null);
    setBusy(true);
    setProgress(0);
    const onProgress = (fraction: number) => setProgress(fraction);
    try {
      const mediaKind = kind === "audio" ? "audio" : "video";
      const title = `Recording ${formatDuration(result.durationMs)}`;
      const upload = await uploadMedia(boardId, result.blob, {
        kind: mediaKind,
        filename: recordingFilename(mediaKind, result.mimeType),
        durationMs: result.durationMs,
        onProgress,
        signal: controller.signal,
      });
      await applyUpload(upload, title, result.durationMs, null, "recording");
      close();
    } catch (error) {
      failUpload(error);
    } finally {
      if (abortRef.current === controller) abortRef.current = null;
      setBusy(false);
      setProgress(null);
    }
  };

  const cancelUpload = () => {
    abortRef.current?.abort();
  };

  const closeDialog = () => {
    abortRef.current?.abort();
    abortRef.current = null;
    recorder.reset();
    close();
  };

  const progressBar = (
    <div className="flex w-full max-w-xs flex-col items-center gap-2">
      <span className="text-sm text-ink-muted">{progressLabel(progress)}</span>
      <div
        role="progressbar"
        aria-label="Upload progress"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={progress === null ? undefined : Math.round(progress * 100)}
        className="h-1.5 w-full overflow-hidden rounded-sm bg-line"
      >
        <div
          className="h-full rounded-sm bg-accent transition-[width]"
          style={{ width: `${Math.round((progress ?? 0) * 100)}%` }}
        />
      </div>
    </div>
  );

  const uploadPanel = (
    <div className="flex flex-col gap-3">
      <div
        role="button"
        tabIndex={busy ? -1 : 0}
        aria-disabled={busy}
        onClick={() => {
          if (!busy) inputRef.current?.click();
        }}
        onKeyDown={(event) => {
          if (!busy && (event.key === "Enter" || event.key === " ")) inputRef.current?.click();
        }}
        onDragOver={(event) => {
          if (busy) return;
          event.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={(event) => {
          event.preventDefault();
          setDragging(false);
          if (busy) return;
          const file = event.dataTransfer.files[0];
          if (file) void processFile(file);
        }}
        className={`flex h-36 flex-col items-center justify-center gap-1 rounded-lg border-2 border-dashed px-4 text-center transition-colors ${
          busy
            ? "cursor-default border-line bg-surface-sunken"
            : dragging
              ? "cursor-pointer border-accent bg-accent-soft"
              : "cursor-pointer border-line-strong bg-surface-sunken hover:bg-surface-muted"
        }`}
      >
        {busy ? (
          progressBar
        ) : (
          <>
            <span className="text-sm font-medium text-ink-soft">Drop a file here or browse</span>
            <span className="text-xs text-ink-faint">{ACCEPT_LABEL[kind]}</span>
            <span className="text-xs text-ink-faint">Up to 200 MB</span>
          </>
        )}
      </div>
      <input
        ref={inputRef}
        type="file"
        accept={ACCEPT[kind]}
        disabled={busy}
        className="hidden"
        onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = "";
          if (file) void processFile(file);
        }}
      />
      {busy ? (
        <button
          type="button"
          className="self-start text-xs font-medium text-ink-muted hover:text-ink hover:underline"
          onClick={cancelUpload}
        >
          Cancel upload
        </button>
      ) : kind !== "image" ? (
        <button
          type="button"
          className="self-start text-xs font-medium text-accent hover:underline"
          onClick={() => openMediaDialog(kind, "record", replaceId)}
        >
          {kind === "audio" ? "Record audio instead" : "Record webcam instead"}
        </button>
      ) : null}
    </div>
  );

  const recordPanel = (
    <div className="flex flex-col gap-3">
      {kind === "video" ? (
        <video
          ref={previewRef}
          muted
          autoPlay
          playsInline
          className="h-48 w-full rounded-md bg-black object-contain"
        />
      ) : null}
      {busy ? (
        <div className="flex flex-col items-center gap-2 rounded-md border border-line bg-surface-sunken px-4 py-3">
          {progressBar}
          <button
            type="button"
            className="text-xs font-medium text-ink-muted hover:text-ink hover:underline"
            onClick={cancelUpload}
          >
            Cancel upload
          </button>
        </div>
      ) : (
        <>
          <div className="flex items-center gap-2 text-sm text-ink-soft">
            {recorder.status === "recording" ? (
              <>
                <span className="h-2.5 w-2.5 animate-pulse rounded-full bg-danger" />
                <span className="tabular-nums">Recording {formatDuration(recorder.elapsedMs)}</span>
              </>
            ) : recorder.status === "requesting" ? (
              <span>Waiting for permission…</span>
            ) : (
              <span>{kind === "audio" ? "Records from your microphone." : "Records from your webcam and microphone."}</span>
            )}
          </div>
          <div className="flex items-center gap-2">
            {recorder.status === "recording" ? (
              <button
                type="button"
                disabled={busy}
                onClick={() => void processRecording()}
                className="rounded-md bg-danger px-3 py-1.5 text-sm font-medium text-white hover:opacity-90 disabled:opacity-50"
              >
                Stop and save
              </button>
            ) : (
              <button
                type="button"
                disabled={busy || recorder.status === "requesting"}
                onClick={() => {
                  setErrorText(null);
                  void recorder.start(kind === "audio" ? "audio" : "video");
                }}
                className="rounded-md bg-accent px-3 py-1.5 text-sm font-medium text-white hover:bg-accent-hover disabled:opacity-50"
              >
                Start recording
              </button>
            )}
            <button
              type="button"
              className="text-xs font-medium text-accent hover:underline"
              onClick={() => {
                recorder.reset();
                openMediaDialog(kind, "upload", replaceId);
              }}
            >
              Upload a file instead
            </button>
          </div>
        </>
      )}
    </div>
  );

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4"
      onPointerDown={(event) => {
        if (event.target === event.currentTarget) closeDialog();
      }}
    >
      <div className="w-[460px] max-w-full rounded-lg bg-surface shadow-xl" role="dialog" aria-modal="true">
        <header className="flex items-center justify-between border-b border-line px-4 py-3">
          <h2 className="text-sm font-semibold text-ink">{titleFor(kind, mode)}</h2>
          <button
            type="button"
            onClick={closeDialog}
            aria-label="Close"
            title="Close"
            className="rounded p-1 text-ink-muted hover:bg-surface-muted"
          >
            <X size={16} />
          </button>
        </header>
        <div className="flex flex-col gap-3 p-4">
          {allowed ? (
            mode === "record" ? (
              recordPanel
            ) : (
              uploadPanel
            )
          ) : (
            <p className="text-sm text-ink-muted">You do not have permission to add media to this board.</p>
          )}
          {errorText ? (
            <p role="alert" className="rounded-sm border border-danger/30 bg-danger-soft px-3 py-2 text-xs text-danger">
              {errorText}
            </p>
          ) : null}
        </div>
      </div>
    </div>
  );
}
