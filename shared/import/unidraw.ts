// UniDraw `.unidraw` file (JSON) and `unidraw-data-v2` clipboard payloads → ImportedBoard.

import { normalizeColor } from "../color";
import { MIN_SIZE } from "../elements";
import { matchFontFamily } from "../fonts";
import { fontFamilyFromUniDraw } from "../fonts";
import { decodeClipboardPayload, extractClipboardPayload } from "./clipboard";
import { applyOpacityPercent, nearestStickyColor, parseCssColor } from "./color";
import { htmlToRichText } from "./text";
import {
  ImportCollector,
  ImportParseError,
  finiteNumber,
  round2,
  type ImportedAsset,
  type ImportedBoard,
} from "./types";
import { imageSize, parseDataUrl } from "./raster";

const UNIDRAW_MARKER = "unidraw-data-v2";
const UNIDRAW_CLIPBOARD_SHIFT = 197; // the encoder adds 59 to every byte
const MAX_TEXT_LENGTH = 20_000;

type RawRecord = Record<string, unknown>;

function record(value: unknown): RawRecord | null {
  return typeof value === "object" && value !== null && !Array.isArray(value) ? (value as RawRecord) : null;
}

function str(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function num(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function pointsList(value: unknown): { x: number; y: number }[] {
  if (!Array.isArray(value)) return [];
  const out: { x: number; y: number }[] = [];
  for (const entry of value) {
    if (Array.isArray(entry)) {
      const x = num(entry[0]);
      const y = num(entry[1]);
      if (x !== null && y !== null) out.push({ x, y });
    } else {
      const obj = record(entry);
      const x = num(obj?.["x"]);
      const y = num(obj?.["y"]);
      if (x !== null && y !== null) out.push({ x, y });
    }
  }
  return out;
}

function alignOf(value: unknown): "left" | "center" | "right" {
  const raw = str(value).toLowerCase();
  if (raw === "m" || raw === "c" || raw === "center" || raw === "middle") return "center";
  if (raw === "e" || raw === "r" || raw === "end" || raw === "right") return "right";
  return "left";
}

function dashOf(value: unknown): "solid" | "dashed" | "dotted" {
  const raw = str(value).toLowerCase();
  if (raw === "da" || raw === "dashed") return "dashed";
  if (raw === "do" || raw === "dotted") return "dotted";
  return "solid";
}

function fontSizeOf(value: unknown, fallback: number): number {
  const size = num(value);
  if (size === null || size <= 0) return fallback;
  return Math.max(8, Math.min(96, Math.round(size)));
}

interface MappedShape {
  shape: "rect" | "ellipse" | "triangle" | "diamond";
  radius?: number;
  /** UniDraw paints these templates dashed regardless of the element's stroke style. */
  dashed?: boolean;
  dotted?: boolean;
  simplified: boolean;
}

function shapeKindFor(value: unknown): MappedShape {
  const raw = str(value).toLowerCase();
  if (raw === "3" || raw === "4") return { shape: "diamond", simplified: false };
  if (raw === "5") return { shape: "ellipse", simplified: false };
  if (raw === "6") return { shape: "triangle", simplified: false };
  if (raw === "1" || raw === "") return { shape: "rect", simplified: false };
  if (raw === "2") return { shape: "rect", radius: 16, simplified: false };
  // BPMN event templates (`bpmn41-se` … `bpmn53-bceni`) are circles.
  if (/^bpmn(4[1-9]|5[0-3])(-|$)/.test(raw)) return { shape: "ellipse", simplified: false };
  // BPMN gateways (`bpmn33` … `bpmn40`) are diamonds.
  if (/^bpmn(3[3-9]|40)$/.test(raw)) return { shape: "diamond", simplified: false };
  // BPMN process/group templates use an 8px radius; the group is painted dashed and the
  // event sub-process dotted by the template regardless of the element's stroke style.
  if (/^bpmn(0|1|2|3|4|54|55)(\.|$|-|$)/.test(raw)) {
    return {
      shape: "rect",
      radius: 8,
      dashed: raw === "bpmn4",
      ...(raw === "bpmn55" ? { dotted: true } : {}),
      simplified: false,
    };
  }
  // BPMN task templates (`bpmn25` plus the marked task variants) are rounded rectangles, radius 16.
  if (/^bpmn(5|6|7|8|9|1[0-9]|2[0-5])$/.test(raw)) return { shape: "rect", radius: 16, simplified: false };
  if (raw.startsWith("bpmn")) return { shape: "rect", radius: 16, simplified: true };
  return { shape: "rect", simplified: true };
}

/** Resolves a source font name into a bundled preset or keeps the raw name for the chooser. */
function fontData(sourceName: string): Record<string, unknown> {
  if (sourceName.length === 0) return {};
  const matched = matchFontFamily(sourceName);
  if (matched !== null) return matched === "sans" ? {} : { fontFamily: matched };
  return { fontName: sourceName };
}

function clampText(text: string): string {
  return text.length > MAX_TEXT_LENGTH ? text.slice(0, MAX_TEXT_LENGTH) : text;
}

interface SourceFiles {
  dataUrls: Map<string, string>;
  assetsById: Map<string, ImportedAsset>;
}

function collectFiles(rawFiles: unknown, collector: ImportCollector): SourceFiles {
  const dataUrls = new Map<string, string>();
  const assetsById = new Map<string, ImportedAsset>();
  const files = record(rawFiles);
  if (!files) return { dataUrls, assetsById };
  for (const [id, value] of Object.entries(files)) {
    const file = record(value);
    const dataUrl = str(file?.["dataURL"] ?? file?.["dataUrl"]);
    if (dataUrl.length === 0) continue;
    dataUrls.set(id, dataUrl);
    const parsed = parseDataUrl(dataUrl);
    if (parsed === null) continue;
    if (!/^image\/(png|jpeg|gif|webp)$/i.test(parsed.mime)) {
      collector.note("Unsupported image formats were skipped");
      continue;
    }
    const size = imageSize(parsed.bytes) ?? { width: 0, height: 0 };
    const mime = parsed.mime === "image/jpg" ? "image/jpeg" : parsed.mime;
    const ext = mime === "image/png" ? "png" : mime === "image/gif" ? "gif" : mime === "image/webp" ? "webp" : "jpg";
    const asset: ImportedAsset = {
      id,
      filename: `${id}.${ext}`,
      mime,
      dataUrl,
      width: size.width,
      height: size.height,
    };
    assetsById.set(id, asset);
    collector.addAsset(asset);
  }
  return { dataUrls, assetsById };
}

interface ElementsContext {
  collector: ImportCollector;
  files: SourceFiles;
  imagesReferenced: Set<string>;
  imagesMissing: Set<string>;
  rotations: number;
  droppedKinds: Map<string, number>;
}

function pushText(
  ctx: ElementsContext,
  text: string,
  geom: { x: number; y: number; w: number; h: number },
  z: number,
  opts: { fontSize: number; align: "left" | "center" | "right"; color: string; marks?: unknown[]; font?: Record<string, unknown> },
): void {
  if (text.trim().length === 0) return;
  ctx.collector.add({
    kind: "text",
    x: round2(geom.x),
    y: round2(geom.y),
    w: round2(Math.max(MIN_SIZE.text.w, geom.w)),
    h: round2(Math.max(MIN_SIZE.text.h, geom.h)),
    z,
    data: {
      text: clampText(text),
      fontSize: opts.fontSize,
      align: opts.align,
      color: opts.color,
      marks: opts.marks ?? [],
      ...(opts.font ?? {}),
    },
  });
}

function textElement(
  ctx: ElementsContext,
  raw: RawRecord,
  geom: { x: number; y: number; w: number; h: number },
  z: number,
): void {
  const style = record(raw["style"]) ?? {};
  const html = str(raw["text"]);
  const rich = htmlToRichText(html);
  if (rich.text.trim().length === 0) return;
  const color = normalizeColor(parseCssColor(style["tc"]) ?? "#111827") || "#111827";
  const lineHeightRaw = num(style["tlh"]);
  const lineHeight = lineHeightRaw !== null && lineHeightRaw >= 1 && lineHeightRaw <= 4 ? lineHeightRaw : 1.1;
  const fontSize = fontSizeOf(style["tfs"], 16);
  const font = fontData(fontFamilyFromUniDraw(style["tff"]));
  // UniDraw wraps only when `tw` is true; otherwise the stored width is the measured single line.
  const wraps = style["tw"] === true;
  ctx.collector.add({
    kind: "text",
    x: round2(geom.x),
    y: round2(geom.y),
    w: round2(Math.max(MIN_SIZE.text.w, geom.w)),
    h: round2(Math.max(MIN_SIZE.text.h, geom.h)),
    z,
    data: {
      text: clampText(rich.text),
      fontSize,
      align: alignOf(style["ta"]),
      color,
      marks: rich.marks,
      nowrap: !wraps,
      lineHeight,
      ...font,
    },
  });
}

function shapeElement(
  ctx: ElementsContext,
  raw: RawRecord,
  geom: { x: number; y: number; w: number; h: number },
  z: number,
): void {
  const style = record(raw["style"]) ?? {};
  const kind = shapeKindFor(raw["shape"]);
  if (kind.simplified) ctx.collector.note("Unsupported UniDraw shape types were imported as rectangles");
  let fill = parseCssColor(style["fc"]);
  const fillEnabled = fill !== null;
  if (fill === null) fill = "#ffffff";
  let stroke = parseCssColor(style["sc"]);
  const strokeEnabled = stroke !== null;
  if (stroke === null) stroke = "#111827";
  const strokeWidth = Math.max(0, Math.min(32, num(style["sw"]) ?? 2));
  // UniDraw `sr` holds corner radii as percentages of half the short side (up to 4 corners).
  const sr = Array.isArray(style["sr"]) ? style["sr"].map((v) => num(v)).filter((v): v is number => v !== null) : [];
  const srPercent = sr.length > 0 ? Math.max(...sr) : 0;
  const radius =
    srPercent > 0
      ? Math.round((Math.min(geom.w, geom.h) / 2) * Math.min(100, srPercent) / 100)
      : kind.radius === undefined
        ? undefined
        : Math.round(Math.min(kind.radius, Math.min(geom.w, geom.h) / 2));
  ctx.collector.add({
    kind: "shape",
    x: round2(geom.x),
    y: round2(geom.y),
    w: round2(Math.max(20, geom.w)),
    h: round2(Math.max(20, geom.h)),
    z,
    data: {
      shape: kind.shape,
      fill,
      stroke,
      strokeWidth: strokeWidth > 0 ? strokeWidth : 2,
      fillEnabled,
      strokeEnabled,
      strokeDash: kind.dashed ? "dashed" : kind.dotted ? "dotted" : dashOf(style["ss"]),
      ...(radius === undefined ? {} : { radius }),
    },
  });
  const rich = htmlToRichText(str(raw["text"]));
  if (rich.text.trim().length > 0) {
    const color = normalizeColor(parseCssColor(style["tc"]) ?? "#111827") || "#111827";
    const fontSize = fontSizeOf(style["tfs"], 16);
    const lineHeightRaw = num(style["tlh"]);
    const lineHeight = lineHeightRaw !== null && lineHeightRaw >= 1 && lineHeightRaw <= 4 ? lineHeightRaw : 1.1;
    const font = fontData(fontFamilyFromUniDraw(style["tff"]));
    const lines = Math.max(1, rich.text.split("\n").length);
    const textH = Math.ceil(lines * fontSize * lineHeight);
    const tva = str(style["tva"]).toLowerCase();
    const labelY =
      tva === "m" || tva === "c"
        ? geom.y + Math.max(0, (geom.h - textH) / 2)
        : tva === "e" || tva === "b"
          ? geom.y + Math.max(0, geom.h - textH - 6)
          : geom.y + 6;
    ctx.collector.add({
      kind: "text",
      x: round2(geom.x + 8),
      y: round2(labelY),
      w: round2(Math.max(MIN_SIZE.text.w, geom.w - 16)),
      h: round2(Math.max(MIN_SIZE.text.h, textH)),
      z: z + 0.1,
      data: {
        text: clampText(rich.text),
        fontSize,
        align: alignOf(style["ta"]),
        color,
        marks: rich.marks,
        nowrap: true,
        lineHeight,
        ...font,
      },
    });
  }
}

function stickyElement(
  ctx: ElementsContext,
  raw: RawRecord,
  geom: { x: number; y: number; w: number; h: number },
  z: number,
): void {
  const style = record(raw["style"]) ?? {};
  const rich = htmlToRichText(str(raw["text"]));
  const fillColor = parseCssColor(style["fc"]);
  const textColor = parseCssColor(style["tc"]);
  const fill = fillColor === null ? undefined : normalizeColor(fillColor);
  const font = fontData(fontFamilyFromUniDraw(style["tff"]));
  ctx.collector.add({
    kind: "sticky",
    x: round2(geom.x),
    y: round2(geom.y),
    w: round2(Math.max(60, geom.w)),
    h: round2(Math.max(60, geom.h)),
    z,
    data: {
      text: clampText(rich.text),
      color: nearestStickyColor(fillColor),
      ...(fill === undefined || fill === "" ? {} : { fill }),
      ...(textColor === null ? {} : { textColor: normalizeColor(textColor) }),
      ...font,
      marks: rich.marks,
    },
  });
}

function imageElement(
  ctx: ElementsContext,
  raw: RawRecord,
  geom: { x: number; y: number; w: number; h: number },
  z: number,
  noteCropped: () => void,
): void {
  const fileId = str(raw["fileId"]);
  const dataUrl = ctx.files.dataUrls.get(fileId);
  const asset = ctx.files.assetsById.get(fileId);
  if (dataUrl === undefined || asset === undefined) {
    ctx.imagesMissing.add(fileId || "unknown");
    return;
  }
  ctx.imagesReferenced.add(asset.id);
  const crop = record(raw["crop"]);
  const cx = Math.max(0, Math.min(1, num(crop?.["x"]) ?? 0));
  const cy = Math.max(0, Math.min(1, num(crop?.["y"]) ?? 0));
  const cw = Math.max(0.001, Math.min(1 - cx, num(crop?.["width"]) ?? 1));
  const ch = Math.max(0.001, Math.min(1 - cy, num(crop?.["height"]) ?? 1));
  const cropped = cx > 0.0005 || cy > 0.0005 || cw < 0.9995 || ch < 0.9995;
  if (cropped) noteCropped();
  // `size` is the full image box; crop is the normalised visible region inside it.
  const x = geom.x + cx * geom.w;
  const y = geom.y + cy * geom.h;
  const w = cw * geom.w;
  const h = ch * geom.h;
  ctx.collector.add({
    kind: "image",
    x: round2(x),
    y: round2(y),
    w: round2(Math.max(20, w)),
    h: round2(Math.max(20, h)),
    z,
    data: cropped ? { crop: { x: cx, y: cy, width: cw, height: ch } } : {},
    assetId: asset.id,
  });
}

function lineElement(
  ctx: ElementsContext,
  raw: RawRecord,
  z: number,
): void {
  const style = record(raw["style"]) ?? {};
  const tips = record(raw["tipPoints"]) ?? {};
  const startTip = record(tips["start"]) ?? {};
  const endTip = record(tips["end"]) ?? {};
  const startAbs = record(startTip["absolutePosition"]) ?? record(startTip["position"]) ?? {};
  const endAbs = record(endTip["absolutePosition"]) ?? record(endTip["position"]) ?? {};
  const sx = num(startAbs["x"]);
  const sy = num(startAbs["y"]);
  const ex = num(endAbs["x"]);
  const ey = num(endAbs["y"]);
  if (sx === null || sy === null || ex === null || ey === null) {
    ctx.collector.skip();
    return;
  }
  const extra = pointsList(raw["points"]);
  const path = [{ x: sx, y: sy }, ...extra, { x: ex, y: ey }];
  const colorRaw = parseCssColor(style["sc"]);
  const stroke = normalizeColor(applyOpacityPercent(colorRaw, num(raw["alpha"]) ?? 100) ?? "#111827") || "#111827";
  const strokeWidth = Math.max(1, Math.min(32, num(style["sw"]) ?? 2));
  const dash = dashOf(style["ss"]);
  const endTipCode = num(style["let"]) ?? 0;
  const startTipCode = num(style["lst"]) ?? 0;
  const arrowhead: "end" | "both" | "none" = endTipCode !== 0 ? (startTipCode !== 0 ? "both" : "end") : "none";
  const segments: { a: { x: number; y: number }; b: { x: number; y: number } }[] = [];
  for (let i = 0; i + 1 < path.length; i += 1) {
    const a = path[i];
    const b = path[i + 1];
    if (!a || !b) continue;
    if (Math.hypot(b.x - a.x, b.y - a.y) < 0.5) continue;
    segments.push({ a, b });
  }
  if (segments.length === 0) {
    ctx.collector.skip();
    return;
  }
  segments.forEach((segment, index) => {
    const minX = Math.min(segment.a.x, segment.b.x);
    const minY = Math.min(segment.a.y, segment.b.y);
    const head = index === segments.length - 1 ? arrowhead : "none";
    ctx.collector.add({
      kind: "arrow",
      x: round2(minX),
      y: round2(minY),
      w: round2(Math.abs(segment.b.x - segment.a.x)),
      h: round2(Math.abs(segment.b.y - segment.a.y)),
      z: z + index * 0.001,
      data: {
        points: [
          round2(segment.a.x - minX),
          round2(segment.a.y - minY),
          round2(segment.b.x - minX),
          round2(segment.b.y - minY),
        ],
        stroke,
        strokeWidth,
        arrowhead: head,
        strokeDash: dash,
      },
    });
  });
  if (segments.length > 1) ctx.collector.note("Multi-point connectors were split into straight segments");
  const caption = Array.isArray(raw["captions"]) ? record(raw["captions"][0]) : null;
  const captionText = htmlToRichText(str(caption?.["text"]));
  if (captionText.text.trim().length > 0) {
    const mid = { x: (sx + ex) / 2 + 8, y: (sy + ey) / 2 - 10 };
    pushText(ctx, captionText.text, { x: mid.x, y: mid.y, w: 160, h: 24 }, z + 0.5, {
      fontSize: fontSizeOf(record(caption?.["style"])?.["tfs"], 12),
      align: "left",
      color: "#111827",
    });
  }
}

function freedrawElement(ctx: ElementsContext, raw: RawRecord, geom: { x: number; y: number; w: number; h: number }, z: number): void {
  const style = record(raw["style"]) ?? {};
  const pts = pointsList(raw["points"]);
  if (pts.length < 2) {
    ctx.collector.skip();
    return;
  }
  const minX = Math.min(...pts.map((p) => p.x));
  const minY = Math.min(...pts.map((p) => p.y));
  const maxX = Math.max(...pts.map((p) => p.x));
  const maxY = Math.max(...pts.map((p) => p.y));
  const width = Math.max(4, geom.w);
  const height = Math.max(4, geom.h);
  const flat: number[] = [];
  for (const p of pts) {
    flat.push(round2(p.x - minX), round2(p.y - minY));
  }
  const colorRaw = parseCssColor(style["sc"]);
  const stroke = normalizeColor(applyOpacityPercent(colorRaw, num(raw["alpha"]) ?? 100) ?? "#111827") || "#111827";
  ctx.collector.add({
    kind: "freehand",
    x: round2(geom.x + minX),
    y: round2(geom.y + minY),
    w: round2(Math.max(4, maxX - minX || width)),
    h: round2(Math.max(4, maxY - minY || height)),
    z,
    data: {
      points: flat,
      stroke,
      strokeWidth: Math.max(1, Math.min(32, num(style["sw"]) ?? 2)),
      strokeDash: dashOf(style["ss"]),
    },
  });
}

function convertElements(rawElements: unknown[], collector: ImportCollector, rawFiles: unknown): void {
  const files = collectFiles(rawFiles, collector);
  const ctx: ElementsContext = {
    collector,
    files,
    imagesReferenced: new Set(),
    imagesMissing: new Set(),
    rotations: 0,
    droppedKinds: new Map(),
  };
  let cropped = 0;
  let frames = 0;
  let links = 0;
  const noteCropped = () => {
    cropped += 1;
  };

  // Frames go underneath everything else, preserving relative z for the rest.
  const ordered = rawElements
    .map((raw, index) => ({ raw: record(raw), index }))
    .filter((entry): entry is { raw: RawRecord; index: number } => entry.raw !== null);
  const zOf = (entry: { raw: RawRecord; index: number }): number => {
    const zIndex = num(entry.raw["zIndex"]);
    return (zIndex ?? entry.index) * 10 + entry.index * 0.001;
  };

  for (const entry of ordered) {
    const raw = entry.raw;
    if (raw["isDeleted"] === true) continue;
    const type = str(raw["type"]).toLowerCase();
    const pos = record(raw["position"]) ?? {};
    const size = record(raw["size"]) ?? {};
    const x = finiteNumber(pos["x"], 0);
    const y = finiteNumber(pos["y"], 0);
    const w = Math.max(1, finiteNumber(size["width"], 0));
    const h = Math.max(1, finiteNumber(size["height"], 0));
    const geom = { x, y, w, h };
    const z = zOf(entry);
    const rotation = num(raw["rotation"]) ?? 0;
    if (Math.abs(rotation) > 0.001 && type !== "line") ctx.rotations += 1;
    if (num(raw["alpha"]) !== null && (num(raw["alpha"]) ?? 100) < 99 && type !== "line" && type !== "freedraw") {
      ctx.collector.note("Element opacity was dropped");
    }

    switch (type) {
      case "sticker":
        stickyElement(ctx, raw, geom, z);
        break;
      case "shape":
        shapeElement(ctx, raw, geom, z);
        break;
      case "text":
        if (/<a[\s>]/i.test(str(raw["text"]))) links += 1;
        textElement(ctx, raw, geom, z);
        break;
      case "image":
        imageElement(ctx, raw, geom, z, noteCropped);
        break;
      case "line":
      case "arrow":
      case "smart-arrow":
        lineElement(ctx, raw, z);
        break;
      case "freedraw":
        freedrawElement(ctx, raw, geom, z);
        break;
      case "frame": {
        frames += 1;
        const style = record(raw["style"]) ?? {};
        const fillColor = parseCssColor(style["fc"]);
        const strokeColor = parseCssColor(style["sc"]);
        ctx.collector.add({
          kind: "shape",
          x: round2(geom.x),
          y: round2(geom.y),
          w: round2(Math.max(20, geom.w)),
          h: round2(Math.max(20, geom.h)),
          z,
          data: {
            shape: "rect",
            fill: normalizeColor(fillColor ?? "#ffffff") || "#ffffff",
            stroke: normalizeColor(strokeColor ?? "#9ca3af") || "#9ca3af",
            strokeWidth: Math.max(1, Math.min(16, num(style["sw"]) ?? 1)),
            fillEnabled: fillColor !== null,
            strokeEnabled: strokeColor !== null,
            strokeDash: dashOf(style["ss"]),
          },
        });
        const nameText = htmlToRichText(str(raw["text"]));
        if (nameText.text.trim().length > 0) {
          pushText(
            ctx,
            nameText.text,
            { x: geom.x + 4, y: geom.y + 4, w: Math.max(MIN_SIZE.text.w, geom.w - 8), h: 24 },
            z + 0.5,
            {
              fontSize: fontSizeOf(style["tfs"], 13),
              align: alignOf(style["ta"]),
              color: normalizeColor(parseCssColor(style["tc"]) ?? "#6b7280") || "#6b7280",
              font: fontData(fontFamilyFromUniDraw(style["tff"])),
            },
          );
        }
        break;
      }
      case "file":
      case "table":
      case "mind-map":
      case "mind-map-node":
        ctx.collector.skip();
        ctx.droppedKinds.set(type, (ctx.droppedKinds.get(type) ?? 0) + 1);
        break;
      default:
        ctx.collector.skip();
        ctx.droppedKinds.set(type || "unknown", (ctx.droppedKinds.get(type || "unknown") ?? 0) + 1);
        break;
    }
  }

  if (frames > 0) collector.note("Frames were imported as rectangle shapes", frames);
  if (links > 0) collector.note("Hyperlinks in text were kept as plain text", links);
  if (ctx.rotations > 0) collector.note("Rotated elements were imported upright", ctx.rotations);
  if (cropped > 0) collector.note("Image crops were imported by showing only the visible region", cropped);
  if (ctx.imagesMissing.size > 0) {
    collector.note("Images without embedded data were skipped", ctx.imagesMissing.size);
  }
  // Unused files (deleted images, etc.) are not uploaded.
  const unused = new Set([...ctx.files.assetsById.keys()].filter((id) => !ctx.imagesReferenced.has(id)));
  if (unused.size > 0) {
    const kept = collector.assets.filter((asset) => !unused.has(asset.id));
    collector.assets.length = 0;
    collector.assets.push(...kept);
  }
  for (const [kind, count] of ctx.droppedKinds) {
    const label =
      kind === "table"
        ? "Tables are not supported"
        : kind === "mind-map" || kind === "mind-map-node"
          ? "Mind maps are not supported"
          : kind === "file"
            ? "Attached files are not supported"
            : "Unsupported elements were skipped";
    collector.note(label, count);
  }
}

interface UnidrawDocument {
  type?: unknown;
  elements?: unknown;
  files?: unknown;
}

function parseDocument(text: string): UnidrawDocument {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new ImportParseError("The file is not valid UniDraw JSON");
  }
  const doc = record(parsed);
  if (!doc) throw new ImportParseError("The file is not a UniDraw board");
  const type = str(doc["type"]).toLowerCase();
  const elements = doc["elements"];
  if (type !== "unidraw" || !Array.isArray(elements)) {
    throw new ImportParseError("The file is not a UniDraw board (missing type \"unidraw\" or elements)");
  }
  return doc as UnidrawDocument;
}

export function parseUnidrawJson(text: string): ImportedBoard {
  const doc = parseDocument(text);
  const collector = new ImportCollector("unidraw");
  convertElements(Array.isArray(doc.elements) ? doc.elements : [], collector, doc.files);
  if (collector.elements.length === 0 && collector.assets.length === 0) {
    throw new ImportParseError("The UniDraw board has no elements to import");
  }
  return collector.finish();
}

/** Decodes a UniDraw clipboard `unidraw-data-v2` payload (the elements codec). */
export function parseUnidrawClipboard(source: string): ImportedBoard | null {
  const base64 = extractClipboardPayload(source, UNIDRAW_MARKER);
  if (base64 === null) return null;
  const decoded = decodeClipboardPayload(base64, UNIDRAW_CLIPBOARD_SHIFT, (value) => {
    const obj = record(value);
    return obj !== null && typeof obj["type"] === "string" && Array.isArray(obj["data"]);
  });
  if (decoded === null) return null;
  const doc = record(decoded.payload);
  if (!doc || str(doc["type"]) !== "unidraw/clipboard") return null;
  const collector = new ImportCollector("unidraw");
  convertElements(Array.isArray(doc["data"]) ? doc["data"] : [], collector, {});
  if (collector.elements.length === 0 && collector.assets.length === 0) return null;
  return collector.finish();
}
