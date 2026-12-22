import { nextZ } from "@shared/elements";
import { IMPORT_FORMAT_LABEL, IMPORTED_KIND_LABEL, MIRO_RTB_EXPLANATION } from "@shared/import";
import { suggestFontFamily, isFontFamilyId } from "@shared/fonts";
import type { UnmatchedImportFont } from "@shared/import/fonts";
import type { ImportedBoard, ImportedElementKind, ImportFormat } from "@shared/import/types";
import { parseDataUrl } from "@shared/import/raster";
import { FileUp } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { createElementsBatch } from "@/api/boards";
import { describeApiError } from "@/api/client";
import { Button } from "@/components/Button";
import { Select } from "@/components/Field";
import { Modal } from "@/components/Modal";
import { screenToWorld } from "@shared/canvas";
import { uploadMedia } from "@/media/uploadMedia";
import { useAuthStore } from "@/store/authStore";
import { useBoardStore } from "@/store/boardStore";
import { useUiStore } from "@/store/uiStore";
import { useViewportStore, viewportCenter, viewportSize } from "@/store/viewportStore";
import { FONT_FAMILIES, fontFamilyStack } from "@shared/fonts";
import type { FontFamilyId } from "@shared/fonts";
import type { TextMeasure } from "@shared/import/fit";
import { importResultMessage, previewImportFonts, runImport, type ImportProgress } from "./runImport";

const ACCEPT: Record<ImportFormat, string> = {
  miro: ".html,.htm,.json,.txt,.rtb",
  unidraw: ".unidraw,.json,.html,.htm,.txt",
  bpmn: ".bpmn,.xml",
};

const FORMAT_HINT: Record<ImportFormat, string> = {
  miro: "Paste the content copied from a Miro board (Ctrl/Cmd+A, then Ctrl/Cmd+C), or upload that copied HTML.",
  unidraw: "Upload a .unidraw export, paste its JSON, or paste copied UniDraw elements.",
  bpmn: "Upload a BPMN 2.0 .bpmn or .xml diagram.",
};

const FORMAT_PLACEHOLDER: Record<ImportFormat, string> = {
  miro: "Paste copied Miro board content here",
  unidraw: "Paste .unidraw JSON or copied UniDraw content here",
  bpmn: "Or paste BPMN 2.0 XML here",
};

interface FinishedImport {
  board: ImportedBoard;
  message: string;
  skippedImages: number;
}

function progressText(progress: ImportProgress): string {
  if (progress.phase === "upload") {
    return progress.total === 0 ? "Preparing images" : `Uploading images ${progress.done}/${progress.total}`;
  }
  return `Placing elements ${progress.done}/${progress.total}`;
}

function summaryRows(board: ImportedBoard): { label: string; count: number }[] {
  const rows: { label: string; count: number }[] = [];
  for (const [kind, count] of Object.entries(board.summary)) {
    const label = kind === "skipped" ? "Skipped" : (IMPORTED_KIND_LABEL[kind as ImportedElementKind] ?? kind);
    rows.push({ label, count });
  }
  return rows.sort((a, b) => a.label.localeCompare(b.label));
}

export function ImportDialog() {
  const format = useUiStore((s) => s.importFormat);
  const close = useUiStore((s) => s.closeImportDialog);
  const pushToast = useUiStore((s) => s.pushToast);
  const boardId = useBoardStore((s) => s.boardId);
  const connection = useBoardStore((s) => s.connection);

  const [text, setText] = useState("");
  const [fileName, setFileName] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<ImportProgress | null>(null);
  const [finished, setFinished] = useState<FinishedImport | null>(null);
  const [unmatchedFonts, setUnmatchedFonts] = useState<UnmatchedImportFont[]>([]);
  const [fontChoices, setFontChoices] = useState<Record<string, FontFamilyId>>({});
  const [inputKey, setInputKey] = useState(0);
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    setText("");
    setFileName(null);
    setError(null);
    setBusy(false);
    setProgress(null);
    setFinished(null);
    setUnmatchedFonts([]);
    setFontChoices({});
    setInputKey((key) => key + 1);
  }, [format]);

  // Detect unbundled fonts as the content changes so the chooser appears before pressing Import.
  useEffect(() => {
    if (format === null || finished !== null) return;
    const trimmed = text.trim();
    if (trimmed.length === 0) {
      setUnmatchedFonts([]);
      return;
    }
    try {
      const preview = previewImportFonts(text, format);
      setUnmatchedFonts(preview.unmatchedFonts);
      setFontChoices((current) => {
        const next: Record<string, FontFamilyId> = {};
        for (const font of preview.unmatchedFonts) {
          const existing = current[font.name];
          if (isFontFamilyId(existing)) next[font.name] = existing;
        }
        return next;
      });
    } catch {
      // Parse errors are reported on Import; keep the chooser quiet while typing.
      setUnmatchedFonts([]);
    }
  }, [text, format, finished]);

  const rows = useMemo(() => (finished ? summaryRows(finished.board) : []), [finished]);

  if (format === null) return null;
  const offline = connection !== "online";
  const canImport = boardId !== null && !offline && !busy && text.trim().length > 0;

  const readFile = async (file: File) => {
    setError(null);
    setFinished(null);
    const lower = file.name.toLowerCase();
    if (lower.endsWith(".rtb")) {
      setText("");
      setFileName(file.name);
      setError(MIRO_RTB_EXPLANATION);
      return;
    }
    const buffer = await file.arrayBuffer();
    const bytes = new Uint8Array(buffer);
    // A ZIP signature means a Miro backup renamed to something else.
    if (bytes.length >= 4 && bytes[0] === 0x50 && bytes[1] === 0x4b && (bytes[2] === 3 || bytes[2] === 4 || bytes[2] === 5)) {
      setText("");
      setFileName(file.name);
      setError(MIRO_RTB_EXPLANATION);
      return;
    }
    const decoded = new TextDecoder("utf-8").decode(bytes);
    setText(decoded);
    setFileName(file.name);
  };

  const startImport = async () => {
    if (boardId === null || busy || text.trim().length === 0) return;
    const userId = useAuthStore.getState().user?.id;
    if (!userId) return;
    const store = useBoardStore.getState();
    const viewport = useViewportStore.getState();
    const centre = viewportCenter();
    const anchor = screenToWorld(viewport, centre.x, centre.y);
    const zStart = nextZ(Object.values(store.elements));

    setBusy(true);
    setError(null);
    setProgress(null);
    try {
      // Measurement uses the bundled @font-face families; make sure they are loaded first.
      if (document.fonts?.ready) await document.fonts.ready.catch(() => undefined);
      const result = await runImport({
        source: text,
        format,
        fontChoices: Object.fromEntries(
          Object.entries(fontChoices).map(([name, choice]) => [name, choice ?? suggestFontFamily(name)]),
        ),
        boardId,
        userId,
        existingCount: Object.keys(store.elements).length,
        anchor,
        zStart,
        now: Date.now(),
        newId: () => crypto.randomUUID(),
        deps: {
          uploadImage: async (asset) => {
            const parsed = parseDataUrl(asset.dataUrl);
            if (!parsed) throw new Error("Invalid image data");
            const blob = new Blob([bytesFrom(parsed.bytes)], { type: parsed.mime });
            const upload = await uploadMedia(boardId, blob, { kind: "image", filename: asset.filename });
            return {
              uploadId: upload.id,
              url: upload.url,
              naturalW: asset.width,
              naturalH: asset.height,
            };
          },
          createBatch: (elements) => createElementsBatch(boardId, elements),
          measureText: canvasTextMeasure(),
          onProgress: setProgress,
        },
      });
      const ids = result.elements.map((element) => element.id);
      for (const element of result.elements) store.upsertElement(element, Math.max(store.rev, element.rev));
      if (ids.length > 0) {
        useBoardStore.getState().setSelection(ids);
        useViewportStore
          .getState()
          .fitAll(Object.values(useBoardStore.getState().elements), viewportSize());
      }
      setFinished({
        board: result.board,
        message: importResultMessage(result, format),
        skippedImages: result.failedImages,
      });
      setText("");
      setFileName(null);
      setUnmatchedFonts([]);
      setFontChoices({});
      setInputKey((key) => key + 1);
      pushToast(importResultMessage(result, format));
    } catch (err) {
      setError(describeApiError(err));
    } finally {
      setBusy(false);
      setProgress(null);
    }
  };

  const title = `Import from ${IMPORT_FORMAT_LABEL[format]}`;
  const footer = finished ? (
    <Button variant="primary" onClick={close}>
      Done
    </Button>
  ) : (
    <>
      <Button onClick={close} disabled={busy}>
        Cancel
      </Button>
      <Button variant="primary" onClick={() => void startImport()} disabled={!canImport}>
        {busy ? "Importing…" : "Import"}
      </Button>
    </>
  );

  return (
    <Modal open onClose={busy ? () => undefined : close} title={title} description={FORMAT_HINT[format]} footer={footer}>
      {finished ? (
        <div className="space-y-3 text-sm text-ink">
          <p>{finished.message}</p>
          <div className="rounded-sm border border-line bg-surface-sunken px-3 py-2">
            <table className="w-full text-[12px]">
              <tbody>
                {rows.map((row) => (
                  <tr key={row.label}>
                    <td className="py-0.5 text-ink-muted">{row.label}</td>
                    <td className="py-0.5 text-right tabular-nums text-ink">{row.count}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {finished.board.notes.length > 0 ? (
            <div>
              <div className="mb-1 text-[12px] font-medium text-ink-soft">Not imported exactly</div>
              <ul className="list-disc space-y-0.5 pl-4 text-[12px] text-ink-muted">
                {finished.board.notes.map((note) => (
                  <li key={note}>{note}</li>
                ))}
              </ul>
            </div>
          ) : null}
          {finished.skippedImages > 0 ? (
            <p className="text-[12px] text-ink-muted">
              {finished.skippedImages} image{finished.skippedImages === 1 ? "" : "s"} could not be uploaded and were skipped.
            </p>
          ) : null}
        </div>
      ) : (
        <div className="space-y-3">
          <div className="flex items-center gap-2">
            <input
              key={inputKey}
              ref={fileRef}
              type="file"
              accept={ACCEPT[format]}
              disabled={busy}
              aria-label={`Choose a ${IMPORT_FORMAT_LABEL[format]} file`}
              onChange={(event) => {
                const file = event.target.files?.[0];
                if (file) void readFile(file);
              }}
              className="hidden"
            />
            <Button size="sm" icon={<FileUp size={14} />} disabled={busy} onClick={() => fileRef.current?.click()}>
              Choose file
            </Button>
            <span className="truncate text-[12px] text-ink-muted">{fileName ?? "or paste below"}</span>
          </div>

          <textarea
            value={text}
            autoFocus
            disabled={busy}
            spellCheck={false}
            aria-label={`${IMPORT_FORMAT_LABEL[format]} content`}
            placeholder={FORMAT_PLACEHOLDER[format]}
            onChange={(event) => {
              setText(event.target.value);
              setFileName(null);
              setError(null);
            }}
            className="h-48 w-full resize-y rounded-sm border border-line bg-surface px-2 py-1.5 font-mono text-[12px] text-ink outline-none focus:border-accent"
          />

          {unmatchedFonts.length > 0 ? (
            <div className="rounded-sm border border-line bg-surface-sunken px-3 py-2">
              <p className="mb-2 text-[12px] text-ink-soft">
                These fonts are not bundled. Choose a replacement:
              </p>
              <div className="flex flex-col gap-2">
                {unmatchedFonts.map((font) => (
                  <label key={font.name} className="flex items-center gap-2 text-[12px] text-ink">
                    <span className="min-w-0 flex-1 truncate" title={font.name}>
                      {font.name}
                      <span className="text-ink-muted"> ({font.count})</span>
                    </span>
                    <Select
                      value={fontChoices[font.name] ?? suggestFontFamily(font.name)}
                      disabled={busy}
                      aria-label={`Replacement font for ${font.name}`}
                      onChange={(event) =>
                        setFontChoices((current) => ({
                          ...current,
                          [font.name]: event.target.value as FontFamilyId,
                        }))
                      }
                      className="w-40"
                    >
                      {FONT_FAMILIES.map((family) => (
                        <option key={family.id} value={family.id}>
                          {family.label}
                        </option>
                      ))}
                    </Select>
                  </label>
                ))}
              </div>
            </div>
          ) : null}

          {error ? (
            <p role="alert" className="rounded-sm border border-danger/30 bg-danger-soft px-3 py-2 text-[12px] text-danger">
              {error}
            </p>
          ) : null}

          {progress ? (
            <p role="status" className="text-[12px] text-ink-muted">
              {progressText(progress)}
            </p>
          ) : null}

          {offline ? (
            <p className="text-[12px] text-warn">Reconnect to the board before importing.</p>
          ) : null}
        </div>
      )}
    </Modal>
  );
}

/** Measures text with a canvas using the same font stack the board renders with. */
function canvasTextMeasure(): TextMeasure | undefined {
  if (typeof document === "undefined") return undefined;
  const context = document.createElement("canvas").getContext("2d");
  if (!context) return undefined;
  return (text, { fontSize, bold, italic, fontFamily }) => {
    context.font = `${italic ? "italic " : ""}${bold ? "700 " : ""}${fontSize}px ${fontFamilyStack(fontFamily)}`;
    return context.measureText(text).width;
  };
}

function bytesFrom(bytes: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(bytes.length);
  copy.set(bytes);
  return copy.buffer;
}
