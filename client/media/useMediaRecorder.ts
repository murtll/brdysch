import { useEffect, useRef, useState } from "react";

export type RecorderStatus = "idle" | "requesting" | "recording" | "error";
export type RecorderError = "permission" | "unsupported" | null;

export interface RecordingResult {
  blob: Blob;
  durationMs: number;
  mimeType: string;
}

export interface MediaRecorderHandle {
  status: RecorderStatus;
  error: RecorderError;
  elapsedMs: number;
  stream: MediaStream | null;
  start: (kind: "audio" | "video") => Promise<void>;
  stop: () => Promise<RecordingResult | null>;
  reset: () => void;
}

const AUDIO_MIME_CANDIDATES = ["audio/webm;codecs=opus", "audio/webm", "audio/mp4"];
const VIDEO_MIME_CANDIDATES = ["video/webm;codecs=vp9", "video/webm", "video/mp4"];
const VIDEO_BITS_PER_SECOND = 2_500_000;
const TIMER_TICK_MS = 200;
const CHUNK_MS = 250;

function pickMimeType(candidates: string[]): string | null {
  if (typeof MediaRecorder === "undefined") return null;
  for (const candidate of candidates) {
    if (MediaRecorder.isTypeSupported(candidate)) return candidate;
  }
  return null;
}

export function useMediaRecorder(): MediaRecorderHandle {
  const [status, setStatus] = useState<RecorderStatus>("idle");
  const [error, setError] = useState<RecorderError>(null);
  const [elapsedMs, setElapsedMs] = useState(0);
  const [stream, setStream] = useState<MediaStream | null>(null);

  const recorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const startedAtRef = useRef(0);
  const mimeRef = useRef("");
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const resolveRef = useRef<((result: RecordingResult | null) => void) | null>(null);

  useEffect(() => {
    return () => {
      if (timerRef.current !== null) clearInterval(timerRef.current);
      const recorder = recorderRef.current;
      recorderRef.current = null;
      if (recorder && recorder.state !== "inactive") {
        recorder.ondataavailable = null;
        recorder.onstop = null;
        try {
          recorder.stop();
        } catch {
          // already torn down by the browser
        }
      }
      streamRef.current?.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
    };
  }, []);

  const releaseStream = () => {
    streamRef.current?.getTracks().forEach((track) => track.stop());
    streamRef.current = null;
    setStream(null);
  };

  const start = async (kind: "audio" | "video") => {
    if (status === "recording" || status === "requesting") return;
    setError(null);
    const mimeType = pickMimeType(kind === "audio" ? AUDIO_MIME_CANDIDATES : VIDEO_MIME_CANDIDATES);
    if (mimeType === null || !navigator.mediaDevices?.getUserMedia) {
      setStatus("error");
      setError("unsupported");
      return;
    }
    setStatus("requesting");
    try {
      const media = await navigator.mediaDevices.getUserMedia(
        kind === "audio" ? { audio: true } : { video: true, audio: true },
      );
      streamRef.current = media;
      setStream(media);
      const options: MediaRecorderOptions =
        kind === "video" ? { mimeType, videoBitsPerSecond: VIDEO_BITS_PER_SECOND } : { mimeType };
      const recorder = new MediaRecorder(media, options);
      mimeRef.current = mimeType;
      chunksRef.current = [];
      recorder.ondataavailable = (event) => {
        if (event.data.size > 0) chunksRef.current.push(event.data);
      };
      recorder.onstop = () => {
        if (timerRef.current !== null) {
          clearInterval(timerRef.current);
          timerRef.current = null;
        }
        const blob = new Blob(chunksRef.current, { type: mimeRef.current });
        chunksRef.current = [];
        const durationMs = Date.now() - startedAtRef.current;
        const resolve = resolveRef.current;
        resolveRef.current = null;
        recorderRef.current = null;
        releaseStream();
        setStatus("idle");
        resolve?.({ blob, durationMs, mimeType: mimeRef.current });
      };
      recorderRef.current = recorder;
      startedAtRef.current = Date.now();
      setElapsedMs(0);
      recorder.start(CHUNK_MS);
      timerRef.current = setInterval(() => setElapsedMs(Date.now() - startedAtRef.current), TIMER_TICK_MS);
      setStatus("recording");
    } catch {
      releaseStream();
      setStatus("error");
      setError("permission");
    }
  };

  const stop = (): Promise<RecordingResult | null> => {
    const recorder = recorderRef.current;
    if (!recorder || recorder.state === "inactive") return Promise.resolve(null);
    return new Promise((resolve) => {
      resolveRef.current = resolve;
      recorder.stop();
    });
  };

  const reset = () => {
    if (timerRef.current !== null) {
      clearInterval(timerRef.current);
      timerRef.current = null;
    }
    const recorder = recorderRef.current;
    recorderRef.current = null;
    resolveRef.current = null;
    if (recorder && recorder.state !== "inactive") {
      recorder.ondataavailable = null;
      recorder.onstop = null;
      try {
        recorder.stop();
      } catch {
        // already stopped
      }
    }
    chunksRef.current = [];
    releaseStream();
    setElapsedMs(0);
    setError(null);
    setStatus("idle");
  };

  return { status, error, elapsedMs, stream, start, stop, reset };
}
