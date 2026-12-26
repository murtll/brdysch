import { useEffect, useRef, useState } from "react";
import { X } from "lucide-react";
import { screenToWorld, type Vec2 } from "@shared/canvas";
import { MAX_UPLOAD_BYTES } from "@shared/constants";
import { DEFAULT_SIZE } from "@shared/elements";
import { can } from "@shared/permissions";
import type { Id, Upload, UploadKind } from "@shared/types";
import { formatDuration } from "@shared/widgets";
import { pastedImageSize } from "@/media/pasteImage";
import { measureImageSize, measureMediaDuration, uploadErrorMessage, uploadMedia } from "@/media/uploadMedia";
import { useMediaRecorder } from "@/media/useMediaRecorder";
import { useBoardStore } from "@/store/boardStore";
import { useUiStore } from "@/store/uiStore";
import { useUploadPlaceholderStore } from "@/store/uploadPlaceholderStore";
import { useViewportStore } from "@/store/viewportStore";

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
  return screenToWorld(viewport, window.innerWidth / 2, window.innerHeight / 2);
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
  const [dragging, setDragging] = useState(false);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const previewRef = useRef<HTMLVideoElement | null>(null);

  const allowed = boardId !== null && role !== null && can(role, "upload:create");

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

  const applyUpload = (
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
    store.createElementAt(kind, centreWorldPoint(), seed);
  };

  const processFile = async (file: File) => {
    if (busy || boardId === null || !allowed) return;
    if (file.size > MAX_UPLOAD_BYTES) {
      pushToast("File is larger than 200 MB", "error");
      return;
    }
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
          const id = store.createElementAt(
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
    setBusy(true);
    setProgress(0);
    const onProgress = (fraction: number) => setProgress(fraction);
    try {
      const size = kind === "image" ? await measureImageSize(file) : null;
      const durationMs = kind === "image" ? 0 : await measureMediaDuration(file, kind);
      const upload = await uploadMedia(boardId, file, {
        kind,
        filename: file.name,
        durationMs: kind === "image" ? undefined : durationMs,
        onProgress,
      });
      applyUpload(upload, upload.originalName, durationMs, size, "upload");
      close();
    } catch (error) {
      pushToast(uploadErrorMessage(error), "error");
    } finally {
      setBusy(false);
      setProgress(null);
    }
  };

  const processRecording = async () => {
    if (boardId === null) return;
    const result = await recorder.stop();
    if (!result) return;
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
      });
      applyUpload(upload, title, result.durationMs, null, "recording");
      close();
    } catch (error) {
      pushToast(uploadErrorMessage(error), "error");
    } finally {
      setBusy(false);
      setProgress(null);
    }
  };

  const closeDialog = () => {
    recorder.reset();
    close();
  };

  const uploadPanel = (
    <div className="flex flex-col gap-3">
      <div
        role="button"
        tabIndex={0}
        onClick={() => inputRef.current?.click()}
        onKeyDown={(event) => {
          if (event.key === "Enter" || event.key === " ") inputRef.current?.click();
        }}
        onDragOver={(event) => {
          event.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={(event) => {
          event.preventDefault();
          setDragging(false);
          const file = event.dataTransfer.files[0];
          if (file) void processFile(file);
        }}
        className={`flex h-36 cursor-pointer flex-col items-center justify-center gap-1 rounded-lg border-2 border-dashed px-4 text-center transition-colors ${
          dragging ? "border-accent bg-accent-soft" : "border-line-strong bg-surface-sunken hover:bg-surface-muted"
        }`}
      >
        {busy ? (
          <div className="flex w-full max-w-xs flex-col items-center gap-2">
            <span className="text-sm text-ink-muted">
              {progress === null ? "Preparing…" : `Uploading ${Math.round(progress * 100)}%`}
            </span>
            <div
              role="progressbar"
              aria-label="Upload progress"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={progress === null ? undefined : Math.round(progress * 100)}
              className="h-1.5 w-full overflow-hidden rounded-pill bg-line"
            >
              <div
                className="h-full rounded-pill bg-accent transition-[width]"
                style={{ width: `${Math.round((progress ?? 0) * 100)}%` }}
              />
            </div>
          </div>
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
        className="hidden"
        onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = "";
          if (file) void processFile(file);
        }}
      />
      {kind !== "image" ? (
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
            {busy ? "Saving…" : "Stop and save"}
          </button>
        ) : (
          <button
            type="button"
            disabled={busy || recorder.status === "requesting"}
            onClick={() => void recorder.start(kind === "audio" ? "audio" : "video")}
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
    </div>
  );

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4"
      onPointerDown={(event) => {
        if (event.target === event.currentTarget) closeDialog();
      }}
    >
      <div className="w-[460px] max-w-full rounded-lg bg-surface shadow-xl">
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
        <div className="p-4">
          {allowed ? (
            mode === "record" ? (
              recordPanel
            ) : (
              uploadPanel
            )
          ) : (
            <p className="text-sm text-ink-muted">You do not have permission to add media to this board.</p>
          )}
        </div>
      </div>
    </div>
  );
}
