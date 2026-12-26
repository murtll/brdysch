// Miro's clipboard payload (`miro-data-v1`) → ImportedBoard. Miro has no public XML/JSON
// export of a board: `.rtb` backups encrypt the widget canvas on Miro's servers, so the
// copy buffer is the only machine-readable source. Everything here is derived from the
// decoded payload structure documented in the Velm importer and UniDraw's Miro converter.

import { normalizeColor } from "../color";
import { MIN_SIZE } from "../elements";
import { fontFamilyFromMiro, matchFontFamily } from "../fonts";
import { decodeClipboardPayload, extractClipboardPayload } from "./clipboard";
import { applyOpacityPercent, miroColor, nearestStickyColor } from "./color";
import { htmlToRichText, type HtmlTextDefaults } from "./text";
import { ImportCollector, ImportParseError, round2, type ImportedBoard } from "./types";

const MIRO_MARKER = "miro-data-v1";
// Decoding adds 197 to every payload byte (Miro's encoder adds 59); the decoder brute-forces if it ever changes.
const MIRO_DECODE_SHIFT = 197;
const MAX_DEPTH = 32;

type Raw = Record<string, unknown>;

function rec(value: unknown): Raw | null {
  return typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Raw) : null;
}

function str(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function num(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function list(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function parseStyle(value: unknown): Raw {
  if (typeof value === "string") {
    try {
      return rec(JSON.parse(value)) ?? {};
    } catch {
      return {};
    }
  }
  return rec(value) ?? {};
}

function styleNum(style: Raw, key: string): number | null {
  return num(style[key]);
}

function styleColor(style: Raw, key: string): string | null {
  return miroColor(style[key]);
}

function textDefaults(style: Raw): HtmlTextDefaults {
  const flag = (key: string): boolean => (styleNum(style, key) ?? 0) > 0;
  // The widget-level text colour is the element's base colour, not a per-run mark.
  return { bold: flag("b"), italic: flag("i"), underline: flag("u"), strike: flag("s") };
}

function fontData(sourceName: string): Record<string, unknown> {
  if (sourceName.length === 0) return {};
  const matched = matchFontFamily(sourceName);
  if (matched !== null) return matched === "sans" ? {} : { fontFamily: matched };
  return { fontName: sourceName };
}

function styleFont(style: Raw): Record<string, unknown> {
  return fontData(fontFamilyFromMiro(style["ffn"]));
}

function alignOf(value: unknown): "left" | "center" | "right" {
  if (value === "c") return "center";
  if (value === "r") return "right";
  return "left";
}

function dashOfBorder(value: unknown): "solid" | "dashed" | "dotted" {
  if (value === 0) return "dotted";
  if (value === 1) return "dashed";
  return "solid";
}

function dashOfLine(value: unknown): "solid" | "dashed" | "dotted" {
  const code = num(value);
  if (code === 1 || code === 2) return "dashed";
  if (code === 3 || code === 0) return "dotted";
  return "solid";
}

interface Placement {
  centre: { x: number; y: number };
  scale: number;
  rotation: number;
  baseW: number;
  baseH: number;
  w: number;
  h: number;
}

interface ObjectsContext {
  objects: Raw[];
  collector: ImportCollector;
  placements: Array<Placement | null>;
  sizes: Array<{ w: number; h: number } | null>;
  notes: {
    rotation: number;
    images: number;
    linkCards: number;
    documents: number;
    tables: number;
    unknown: number;
    links: number;
    unsupportedShapes: number;
    curvedConnectors: number;
    skippedConnectors: number;
    dashedUnsupported: number;
  };
}

function widgetOf(obj: Raw): { type: string; json: Raw } | null {
  const data = rec(obj["widgetData"]);
  if (!data) return null;
  const json = rec(data["json"]);
  return { type: str(data["type"]), json: json ?? {} };
}

/** Unscaled widget extent, read from wherever its type stores it. */
function baseSize(obj: Raw, widget: { type: string; json: Raw } | null): { w: number; h: number } {
  const json = widget?.json ?? {};
  const size = rec(json["size"]);
  const crop = rec(json["crop"]);
  const resource = rec(json["resource"]);
  let width =
    num(size?.["width"]) ?? num(json["width"]) ?? num(crop?.["width"]) ?? num(resource?.["width"]) ?? 0;
  let height =
    num(size?.["height"]) ?? num(json["height"]) ?? num(crop?.["height"]) ?? num(resource?.["height"]) ?? 0;
  // `paint` (ink) carries no size field: its extent is the bounding box of its points.
  if (widget?.type === "paint") {
    const points = list(json["points"])
      .map((entry) => rec(entry))
      .map((entry) => ({ x: num(entry?.["x"]), y: num(entry?.["y"]) }))
      .filter((p): p is { x: number; y: number } => p.x !== null && p.y !== null);
    if (points.length > 0) {
      const xs = points.map((p) => p.x);
      const ys = points.map((p) => p.y);
      width = Math.max(...xs) - Math.min(...xs);
      height = Math.max(...ys) - Math.min(...ys);
    }
  }
  void obj;
  return { w: Math.max(0, width), h: Math.max(0, height) };
}

function scaleOf(json: Raw): number {
  const scale = rec(json["scale"]);
  return num(scale?.["scale"]) ?? num(json["relativeScale"]) ?? 1;
}

function rotationOf(json: Raw): number {
  const rotation = rec(json["rotation"]);
  return num(rotation?.["rotation"]) ?? num(json["relativeRotation"]) ?? 0;
}

function offsetOf(json: Raw): { x: number; y: number; parentRelative: boolean } {
  const position = rec(json["_position"]);
  const offset = rec(position?.["offsetPx"]);
  return {
    x: num(offset?.["x"]) ?? 0,
    y: num(offset?.["y"]) ?? 0,
    parentRelative: str(position?.["schema"]) === "parentOffsetPx",
  };
}

function parentIndexOf(json: Raw): number | null {
  const parent = json["_parent"];
  if (typeof parent === "number" && Number.isInteger(parent)) return parent;
  const obj = rec(parent);
  const index = num(obj?.["index"]);
  return index !== null && Number.isInteger(index) ? index : null;
}

function placementFor(ctx: ObjectsContext, index: number, depth: number): Placement | null {
  const cached = ctx.placements[index];
  if (cached) return cached;
  if (depth > MAX_DEPTH) return null;
  const obj = ctx.objects[index];
  if (!obj) return null;
  const widget = widgetOf(obj);
  const json = widget?.json ?? {};
  const scale = scaleOf(json);
  const rotation = rotationOf(json);
  const base = ctx.sizes[index] ?? baseSize(obj, widget);
  const offset = offsetOf(json);
  let cx = offset.x;
  let cy = offset.y;
  if (offset.parentRelative) {
    const parentIndex = parentIndexOf(json);
    if (parentIndex !== null && parentIndex !== index && parentIndex >= 0 && parentIndex < ctx.objects.length) {
      // Paranoia against reading the cache while it is still being built for this index.
      ctx.placements[index] = null;
      const parent = placementFor(ctx, parentIndex, depth + 1);
      if (parent) {
        cx = parent.centre.x + offset.x * parent.scale - (parent.baseW * parent.scale) / 2;
        cy = parent.centre.y + offset.y * parent.scale - (parent.baseH * parent.scale) / 2;
      }
    }
  }
  const placement: Placement = {
    centre: { x: cx, y: cy },
    scale,
    rotation,
    baseW: base.w,
    baseH: base.h,
    w: base.w * scale,
    h: base.h * scale,
  };
  ctx.placements[index] = placement;
  return placement;
}

function shapeForMiro(rawShape: unknown, stencilId: string): { shape: "rect" | "ellipse" | "triangle" | "diamond"; simplified: boolean } {
  if (stencilId.length > 0) {
    const id = stencilId.toLowerCase();
    if (id.includes("decision")) return { shape: "diamond", simplified: false };
    if (id.includes("terminator") || id.includes("connector") || id.includes("summing")) {
      return { shape: "ellipse", simplified: false };
    }
    if (id.startsWith("flowchart-")) return { shape: "rect", simplified: false };
    return { shape: "rect", simplified: true };
  }
  const code = typeof rawShape === "number" ? rawShape : Number(rawShape);
  switch (code) {
    case 4:
      return { shape: "ellipse", simplified: false };
    case 5:
      return { shape: "triangle", simplified: false };
    case 8:
      return { shape: "diamond", simplified: false };
    case 3:
    case 7:
      return { shape: "rect", simplified: false };
    default:
      return { shape: "rect", simplified: Number.isFinite(code) || rawShape !== undefined };
  }
}

function addText(
  ctx: ObjectsContext,
  html: string,
  geom: { x: number; y: number; w: number; h: number },
  z: number,
  style: Raw,
  defaults: HtmlTextDefaults,
  fallbackFontSize = 16,
): void {
  const rich = htmlToRichText(html, defaults);
  if (rich.text.trim().length === 0) return;
  const fs = styleNum(style, "fs");
  const fontSize = fs !== null && fs > 0 ? Math.max(8, Math.min(96, Math.round(fs))) : fallbackFontSize;
  const textColor = defaults.color ?? "#111827";
  const font = styleFont(style);
  ctx.collector.add({
    kind: "text",
    x: round2(geom.x),
    y: round2(geom.y),
    w: round2(Math.max(MIN_SIZE.text.w, geom.w)),
    h: round2(Math.max(MIN_SIZE.text.h, geom.h)),
    z,
    data: {
      text: rich.text.slice(0, 20_000),
      fontSize,
      align: alignOf(style["ta"]),
      color: normalizeColor(textColor) || "#111827",
      nowrap: false,
      marks: rich.marks,
      ...font,
    },
  });
}

function addConnector(ctx: ObjectsContext, json: Raw, style: Raw, z: number): void {
  const endPoint = (side: "primary" | "secondary"): { x: number; y: number } | null => {
    const raw = rec(json[side]);
    if (!raw) return null;
    const point = rec(raw["point"]);
    const px = num(point?.["x"]);
    const py = num(point?.["y"]);
    if (px === null || py === null) return null;
    const targetRaw = num(raw["widgetIndex"]);
    const target = targetRaw !== null && Number.isInteger(targetRaw) ? targetRaw : -1;
    if (target >= 0 && target < ctx.objects.length) {
      const placement = placementFor(ctx, target, 0);
      if (placement) {
        // Normalised 0..1 attachment on the target's bounds.
        const x = placement.centre.x + (px - 0.5) * placement.w;
        const y = placement.centre.y + (py - 0.5) * placement.h;
        return { x, y };
      }
    }
    // Free endpoints store canvas coordinates; normalised values without a target are unusable.
    if (Math.abs(px) > 2 || Math.abs(py) > 2) return { x: px, y: py };
    return null;
  };
  const start = endPoint("primary");
  const end = endPoint("secondary");
  if (!start || !end || Math.hypot(end.x - start.x, end.y - start.y) < 1) {
    ctx.notes.skippedConnectors += 1;
    return;
  }
  const extra = list(json["points"])
    .map((entry) => rec(entry))
    .filter((entry): entry is Raw => entry !== null);
  if (extra.length > 0) ctx.notes.curvedConnectors += 1;
  const color = applyOpacityPercent(styleColor(style, "lc") ?? "#111827", undefined) ?? "#111827";
  const thickness = Math.max(1, Math.min(32, styleNum(style, "t") ?? 2));
  const startArrow = (styleNum(style, "a_start") ?? 0) !== 0;
  const endArrow = (styleNum(style, "a_end") ?? 0) !== 0;
  const arrowhead: "end" | "both" | "none" = endArrow && startArrow ? "both" : endArrow || startArrow ? "end" : "none";
  const minX = Math.min(start.x, end.x);
  const minY = Math.min(start.y, end.y);
  const w = Math.abs(end.x - start.x);
  const h = Math.abs(end.y - start.y);
  ctx.collector.add({
    kind: "arrow",
    x: round2(minX),
    y: round2(minY),
    w: round2(w),
    h: round2(h),
    z,
    data: {
      points: [round2(start.x - minX), round2(start.y - minY), round2(end.x - minX), round2(end.y - minY)],
      stroke: normalizeColor(color) || "#111827",
      strokeWidth: thickness,
      arrowhead,
      strokeDash: dashOfLine(style["ls"]),
    },
  });
  const captions = rec(json["line"])?.["captions"];
  if (Array.isArray(captions)) {
    const first = rec(captions[0]) ?? (typeof captions[0] === "string" ? { text: captions[0] } : null);
    const text = first ? htmlToRichText(str(first["text"])) : null;
    if (text && text.text.trim().length > 0) {
      addText(
        ctx,
        text.text,
        { x: (start.x + end.x) / 2 + 8, y: (start.y + end.y) / 2 - 18, w: 160, h: 24 },
        z + 0.5,
        {},
        {},
        12,
      );
    }
  }
}

function hasAnchor(html: string): boolean {
  return /<a[\s>]/i.test(html);
}

function convertObject(ctx: ObjectsContext, index: number): void {
  const obj = ctx.objects[index];
  if (!obj) return;
  const objectType = num(obj["type"]) ?? 14;
  const widget = widgetOf(obj);
  if (objectType === 10 || widget === null) return;

  const json = widget.json;
  const z = index;
  const placement = placementFor(ctx, index, 0);
  const type = widget.type;
  if (type === "line") {
    addConnector(ctx, json, parseStyle(json["style"]), z);
    return;
  }
  if (!placement) {
    ctx.collector.skip();
    return;
  }
  if (Math.abs(placement.rotation) > 0.01) ctx.notes.rotation += 1;
  const style = parseStyle(json["style"]);
  const x = placement.centre.x - placement.w / 2;
  const y = placement.centre.y - placement.h / 2;
  const geom = { x, y, w: Math.max(20, placement.w), h: Math.max(20, placement.h) };

  switch (type) {
    case "sticker": {
      if (hasAnchor(str(json["text"]))) ctx.notes.links += 1;
      const rich = htmlToRichText(str(json["text"]), textDefaults(style));
      const fillColor = styleColor(style, "sbc");
      const textColor = styleColor(style, "tc");
      const font = styleFont(style);
      ctx.collector.add({
        kind: "sticky",
        x: round2(x),
        y: round2(y),
        w: round2(Math.max(60, placement.w)),
        h: round2(Math.max(60, placement.h)),
        z,
        data: {
          text: rich.text.slice(0, 20_000),
          color: nearestStickyColor(fillColor),
          ...(fillColor === null ? {} : { fill: normalizeColor(fillColor) }),
          ...(textColor === null ? {} : { textColor: normalizeColor(textColor) }),
          ...font,
          marks: rich.marks,
        },
      });
      break;
    }
    case "text": {
      const fs = styleNum(style, "fs");
      const fontSize = fs !== null && fs > 0 ? fs * placement.scale : 16 * placement.scale;
      if (hasAnchor(str(json["text"]))) ctx.notes.links += 1;
      const rich = htmlToRichText(str(json["text"]), textDefaults(style));
      if (rich.text.trim().length === 0) break;
      const colorCandidate = styleColor(style, "tc") ?? "#111827";
      const font = styleFont(style);
      ctx.collector.add({
        kind: "text",
        x: round2(x),
        y: round2(y),
        w: round2(Math.max(MIN_SIZE.text.w, placement.w)),
        h: round2(Math.max(MIN_SIZE.text.h, placement.h)),
        z,
        data: {
          text: rich.text.slice(0, 20_000),
          fontSize: Math.max(8, Math.min(96, Math.round(fontSize))),
          align: alignOf(style["ta"]),
          color: normalizeColor(colorCandidate) || "#111827",
          nowrap: false,
          marks: rich.marks,
          ...font,
        },
      });
      break;
    }
    case "shape":
    case "stencil": {
      const stencilSchema = rec(json["schema"]);
      const stencilId = str(stencilSchema?.["id"]);
      const mapped = shapeForMiro(json["shape"], stencilId);
      if (mapped.simplified) ctx.notes.unsupportedShapes += 1;
      const fillColor = styleColor(style, "bc");
      const strokeColor = styleColor(style, "brc");
      const strokeWidthRaw = styleNum(style, "brw") ?? 2;
      const borderStyle = styleNum(style, "brs");
      ctx.collector.add({
        kind: "shape",
        x: round2(geom.x),
        y: round2(geom.y),
        w: round2(geom.w),
        h: round2(geom.h),
        z,
        data: {
          shape: mapped.shape,
          fill: normalizeColor(fillColor ?? "#ffffff") || "#ffffff",
          stroke: normalizeColor(strokeColor ?? "#111827") || "#111827",
          strokeWidth: Math.max(1, Math.min(32, strokeWidthRaw)),
          fillEnabled: fillColor !== null,
          strokeEnabled: strokeColor !== null,
          strokeDash: dashOfBorder(borderStyle),
        },
      });
      const nameTexts = rec(rec(rec(stencilSchema?.["data"])?.["texts"])?.["name"]);
      const html = str(json["text"]) || str(nameTexts?.["text"]);
      if (html.trim().length > 0) {
        const fs = (styleNum(style, "fs") ?? 14) * placement.scale;
        const fontSize = Math.max(8, Math.min(96, Math.round(fs)));
        const defaults = textDefaults(style);
        const rich = htmlToRichText(html, defaults);
        if (rich.text.trim().length > 0) {
          const textH = Math.ceil(Math.max(1, rich.text.split("\n").length) * fontSize * 1.35);
          ctx.collector.add({
            kind: "text",
            x: round2(geom.x + 8),
            y: round2(geom.y + Math.max(4, (geom.h - textH) / 2)),
            w: round2(Math.max(MIN_SIZE.text.w, geom.w - 16)),
            h: round2(Math.max(MIN_SIZE.text.h, textH)),
            z: z + 0.1,
            data: {
              text: rich.text.slice(0, 20_000),
              fontSize,
              align: mapped.shape === "rect" ? alignOf(style["ta"]) : "center",
              color: normalizeColor(styleColor(style, "tc") ?? "#111827") || "#111827",
              nowrap: false,
              ...styleFont(style),
              marks: rich.marks,
            },
          });
        }
      }
      break;
    }
    case "paint": {
      const points = list(json["points"])
        .map((entry) => rec(entry))
        .map((entry) => ({ x: num(entry?.["x"]), y: num(entry?.["y"]) }))
        .filter((p): p is { x: number; y: number } => p.x !== null && p.y !== null);
      if (points.length < 2) {
        ctx.collector.skip();
        break;
      }
      const minX = Math.min(...points.map((p) => p.x));
      const minY = Math.min(...points.map((p) => p.y));
      const maxX = Math.max(...points.map((p) => p.x));
      const maxY = Math.max(...points.map((p) => p.y));
      const scale = placement.scale;
      const flat: number[] = [];
      for (const point of points) flat.push(round2((point.x - minX) * scale), round2((point.y - minY) * scale));
      const opacityRaw = styleNum(style, "lo");
      // `lo` is 0..1 in observed payloads; tolerate 0..100 percentages too.
      const opacityPercent =
        opacityRaw === null ? 100 : opacityRaw <= 1 ? Math.round(opacityRaw * 100) : Math.min(100, opacityRaw);
      const color = applyOpacityPercent(styleColor(style, "lc") ?? "#111827", opacityPercent) ?? "#111827";
      ctx.collector.add({
        kind: "freehand",
        x: round2(x),
        y: round2(y),
        w: round2(Math.max(4, (maxX - minX) * scale)),
        h: round2(Math.max(4, (maxY - minY) * scale)),
        z,
        data: {
          points: flat,
          stroke: normalizeColor(color) || "#111827",
          strokeWidth: Math.max(1, Math.min(32, (styleNum(style, "t") ?? 2) * scale)),
        },
      });
      break;
    }
    case "image": {
      // The clipboard carries only `resource.id` references; pixel bytes need the .rtb archive,
      // whose widget canvas and asset encryption key never leave Miro's servers.
      ctx.notes.images += 1;
      ctx.collector.skip();
      break;
    }
    case "preview":
    case "embed": {
      const og = rec(json["openGraph"]) ?? {};
      const custom = rec(json["custom_data"]) ?? {};
      const title = str(og["title"]) || str(custom["title"]) || str(json["title"]);
      const url = str(og["url"]) || str(custom["url"]) || str(rec(json["path"])?.["path"]);
      const description = str(og["description"]) || str(custom["description"]);
      const lines = [title, url, description].map((line) => line.trim()).filter((line) => line.length > 0);
      if (lines.length === 0) {
        ctx.collector.skip();
        break;
      }
      ctx.notes.linkCards += 1;
      ctx.collector.add({
        kind: "text",
        x: round2(geom.x),
        y: round2(geom.y),
        w: round2(Math.max(120, geom.w)),
        h: round2(Math.max(MIN_SIZE.text.h, geom.h)),
        z,
        data: {
          text: lines.join("\n").slice(0, 20_000),
          fontSize: 14,
          align: "left",
          color: "#111827",
          nowrap: false,
          marks: [],
        },
      });
      break;
    }
    case "frame": {
      const background = styleColor(style, "bc");
      const border = styleColor(style, "sc") ?? "#9ca3af";
      const fill = background === null ? "#ffffff" : normalizeColor(background) || "#ffffff";
      ctx.collector.add({
        kind: "shape",
        x: round2(geom.x),
        y: round2(geom.y),
        w: round2(geom.w),
        h: round2(geom.h),
        z: z - 1_000_000,
        data: {
          shape: "rect",
          fill,
          stroke: normalizeColor(border) || "#9ca3af",
          strokeWidth: 1,
          fillEnabled: background !== null,
          strokeEnabled: true,
        },
      });
      const title = str(json["text"]).trim();
      if (title.length > 0) {
        ctx.collector.add({
          kind: "text",
          x: round2(geom.x + 8),
          y: round2(geom.y + 6),
          w: round2(Math.max(MIN_SIZE.text.w, geom.w - 16)),
          h: 24,
          z: z - 999_999,
          data: { text: title.slice(0, 20_000), fontSize: 14, align: "left", color: "#4b5563", marks: [] },
        });
      }
      break;
    }
    case "structured_document": {
      const content = list(json["content"]);
      let text = "";
      for (const op of content) {
        const insert = rec(op)?.["insert"];
        if (typeof insert === "string") text += insert;
      }
      text = text.trim();
      if (text.length === 0) {
        ctx.collector.skip();
        break;
      }
      const escaped = text
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/\n/g, "<br>");
      addText(ctx, escaped, geom, z, {}, {}, 14);
      break;
    }
    case "document":
      ctx.notes.documents += 1;
      ctx.collector.skip();
      break;
    case "table":
    case "grid":
    case "grid_text":
      ctx.notes.tables += 1;
      ctx.collector.skip();
      break;
    default:
      ctx.notes.unknown += 1;
      ctx.collector.skip();
      break;
  }
}

function convertObjects(objects: unknown[], collector: ImportCollector): void {
  const rawObjects = objects.map(rec).filter((obj): obj is Raw => obj !== null);
  const sizes = rawObjects.map((obj) => baseSize(obj, widgetOf(obj)));
  const ctx: ObjectsContext = {
    objects: rawObjects,
    collector,
    placements: rawObjects.map(() => null),
    sizes,
    notes: {
      rotation: 0,
      images: 0,
      linkCards: 0,
      documents: 0,
      tables: 0,
      unknown: 0,
      links: 0,
      unsupportedShapes: 0,
      curvedConnectors: 0,
      skippedConnectors: 0,
      dashedUnsupported: 0,
    },
  };
  rawObjects.forEach((_, index) => convertObject(ctx, index));

  if (ctx.notes.rotation > 0) collector.note("Rotated elements were imported upright", ctx.notes.rotation);
  if (ctx.notes.images > 0) {
    collector.note(
      "Images were skipped: Miro's clipboard carries only image references, not the image files",
      ctx.notes.images,
    );
  }
  if (ctx.notes.linkCards > 0) collector.note("Link cards were imported as plain text", ctx.notes.linkCards);
  if (ctx.notes.documents > 0) collector.note("Embedded documents were skipped", ctx.notes.documents);
  if (ctx.notes.tables > 0) collector.note("Tables are not supported", ctx.notes.tables);
  if (ctx.notes.unsupportedShapes > 0) {
    collector.note("Some shape types were imported as rectangles", ctx.notes.unsupportedShapes);
  }
  if (ctx.notes.curvedConnectors > 0) {
    collector.note("Connectors were straightened between their endpoints", ctx.notes.curvedConnectors);
  }
  if (ctx.notes.skippedConnectors > 0) {
    collector.note("Connectors with a free endpoint at an unknown position were skipped", ctx.notes.skippedConnectors);
  }
  if (ctx.notes.links > 0) collector.note("Hyperlinks in text were kept as plain text", ctx.notes.links);
  if (ctx.notes.unknown > 0) collector.note("Unsupported Miro elements were skipped", ctx.notes.unknown);
}

function looksLikeMiroEnvelope(value: unknown): boolean {
  const obj = rec(value);
  if (!obj) return false;
  const data = rec(obj["data"]);
  return data !== null && Array.isArray(data["objects"]);
}

/** Parses a clipboard HTML string or a `miro-data-v1` payload JSON text. */
export function parseMiroClipboard(source: string): ImportedBoard {
  const trimmed = source.trim();
  if (trimmed.startsWith("{")) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      throw new ImportParseError("The file is not valid Miro clipboard JSON");
    }
    if (!looksLikeMiroEnvelope(parsed)) {
      throw new ImportParseError("The JSON does not look like a copied Miro board");
    }
    const data = rec(rec(parsed)?.["data"]);
    const collector = new ImportCollector("miro");
    convertObjects(list(data?.["objects"]), collector);
    if (collector.elements.length === 0) throw new ImportParseError("The copied Miro board has no elements to import");
    return collector.finish();
  }

  const base64 = extractClipboardPayload(source, MIRO_MARKER);
  if (base64 === null) {
    throw new ImportParseError(
      "No Miro clipboard data found. Copy the board in Miro (Ctrl+A, then Ctrl+C) and paste the copied content here.",
    );
  }
  const decoded = decodeClipboardPayload(base64, MIRO_DECODE_SHIFT, looksLikeMiroEnvelope);
  if (decoded === null) {
    throw new ImportParseError("The Miro clipboard payload could not be decoded (it may be truncated)");
  }
  const envelope = rec(decoded.payload);
  const data = rec(envelope?.["data"]);
  const collector = new ImportCollector("miro");
  convertObjects(list(data?.["objects"]), collector);
  if (collector.elements.length === 0) {
    throw new ImportParseError("The copied Miro board has no elements to import");
  }
  return collector.finish();
}

/** True when the given HTML/text contains a Miro clipboard marker. */
export function looksLikeMiroClipboard(source: string): boolean {
  return source.includes(MIRO_MARKER);
}

export const MIRO_RTB_EXPLANATION =
  "Miro board backups (.rtb) keep the board content encrypted with a key that never leaves Miro's servers, so they cannot be imported. In Miro select everything (Ctrl/Cmd+A), copy it (Ctrl/Cmd+C) and paste the copied content here instead.";

/** Exposed for tests: encode a payload the way Miro's clipboard does (byte add + unpadded base64). */
export function encodeMiroClipboardForTests(payload: unknown): string {
  const bytes = new TextEncoder().encode(JSON.stringify(payload));
  const shiftedBytes = new Uint8Array(bytes.length);
  for (let i = 0; i < bytes.length; i += 1) shiftedBytes[i] = ((bytes[i] ?? 0) + 59) & 0xff;
  let binary = "";
  for (const byte of shiftedBytes) binary += String.fromCharCode(byte);
  const base64 = btoa(binary).replace(/=+$/, "");
  return `&lt;span data-meta="&lt;--(miro-data-v1)${base64}(/miro-data-v1)--&gt;"&gt;&lt;/span&gt;`;
}
