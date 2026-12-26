import { describe, expect, it } from "vitest";
import { parseBpmn } from "./bpmn";
import { htmlToRichText, htmlToPlainText } from "./text";
import { miroColor, nearestStickyColor, parseCssColor } from "./color";
import { encodeMiroClipboardForTests, parseMiroClipboard } from "./miro";
import { parseUnidrawClipboard, parseUnidrawJson } from "./unidraw";
import { ImportParseError } from "./types";
import { parseImport, detectImportFormat } from "./index";
import { decodeClipboardPayload, extractClipboardPayload } from "./clipboard";
import { imageSize, parseDataUrl } from "./raster";
import { parseXml } from "./xml";

const PNG_1PX_BASE64 =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

function unidrawDoc(elements: unknown[], files: Record<string, unknown> = {}): string {
  return JSON.stringify({ type: "unidraw", version: 1, source: "https://unidraw.io", elements, files });
}

function baseElement(overrides: Record<string, unknown>): Record<string, unknown> {
  return {
    id: "el-1",
    schema: 2,
    position: { x: 100, y: 200 },
    size: { width: 120, height: 40 },
    zIndex: 1,
    rotation: 0,
    alpha: 100,
    isDeleted: false,
    isDTO: true,
    ...overrides,
  };
}

describe("UniDraw parser", () => {
  it("imports text with rich formatting from HTML", () => {
    const board = parseUnidrawJson(
      unidrawDoc([
        baseElement({
          type: "text",
          text: "<p>She <strong>was</strong> upset &amp; left</p>",
          style: { tc: "#b27d7d", tfs: 12, ta: "s" },
        }),
      ]),
    );
    expect(board.summary["text"]).toBe(1);
    const text = board.elements[0];
    expect(text?.kind).toBe("text");
    expect(text?.data["text"]).toBe("She was upset & left");
    expect(text?.data["fontSize"]).toBe(12);
    expect(text?.data["color"]).toBe("#b27d7d");
    expect(text?.data["marks"]).toEqual([{ start: 4, end: 7, bold: true }]);
  });

  it("imports bundled UniDraw font families into their presets and keeps unknown ones for the chooser", () => {
    const board = parseUnidrawJson(
      unidrawDoc([
        baseElement({ id: "sans", type: "text", text: "<p>sans</p>", style: { tfs: 12, tff: "Inter, Segoe UI Emoji" } }),
        baseElement({ id: "serif", type: "text", text: "<p>serif</p>", style: { tfs: 12, tff: "EB Garamond, Segoe UI Emoji" } }),
        baseElement({ id: "mono", type: "text", text: "<p>mono</p>", style: { tfs: 12, tff: "IBM Plex Mono, Segoe UI Emoji" } }),
        baseElement({ id: "script", type: "text", text: "<p>script</p>", style: { tfs: 12, tff: "Caveat, Segoe UI Emoji" } }),
        baseElement({ id: "sticky", type: "sticker", text: "<p>note</p>", style: { fc: "#fff79e", tff: "EB Garamond, Segoe UI Emoji" } }),
        baseElement({ id: "unknown", type: "text", text: "<p>unknown</p>", style: { tfs: 12, tff: "Neue Haas Unica, Segoe UI Emoji" } }),
      ]),
    );
    const byText = new Map(board.elements.map((element) => [element.data["text"] ?? "note", element]));
    // The default sans preset is omitted to keep stored data lean.
    expect(byText.get("sans")?.data["fontFamily"]).toBeUndefined();
    expect(byText.get("serif")?.data["fontFamily"]).toBe("serif");
    expect(byText.get("mono")?.data["fontFamily"]).toBe("mono");
    expect(byText.get("script")?.data["fontFamily"]).toBe("handwriting");
    expect(byText.get("note")?.data["fontFamily"]).toBe("serif");
    // Not bundled: the raw family name is kept for the chooser step.
    expect(byText.get("unknown")?.data["fontName"]).toBe("neue haas unica");
    expect(byText.get("unknown")?.data["fontFamily"]).toBeUndefined();
  });

  it("maps shapes, fills, strokes and their embedded labels", () => {
    const board = parseUnidrawJson(
      unidrawDoc([
        baseElement({
          type: "shape",
          shape: "5",
          text: "<p>Hello</p>",
          style: { fc: "#E3F2E8", sc: "#6D9F89", sw: 2, ss: "da", tc: "#3A3A3A", tfs: 12, ta: "m" },
        }),
        baseElement({ id: "el-2", type: "shape", shape: "3", text: "<p></p>", style: { fc: "transparent", sc: "transparent", sw: 2 } }),
      ]),
    );
    const shape = board.elements.find((element) => element.kind === "shape");
    expect(shape?.data).toMatchObject({
      shape: "ellipse",
      fill: "#e3f2e8",
      stroke: "#6d9f89",
      fillEnabled: true,
      strokeEnabled: true,
      strokeDash: "dashed",
    });
    const label = board.elements.find((element) => element.kind === "text");
    expect(label?.data["text"]).toBe("Hello");
    const diamond = board.elements.filter((element) => element.kind === "shape")[1];
    expect(diamond?.data).toMatchObject({ shape: "diamond", fillEnabled: false, strokeEnabled: false });
  });

  it("maps UniDraw BPMN templates: group is a dashed rounded frame, task a rounded rectangle", () => {
    const board = parseUnidrawJson(
      unidrawDoc([
        baseElement({ id: "group", type: "shape", shape: "bpmn4", text: "<p></p>", style: { fc: "transparent", sc: "#6D9F89", sw: 2, ss: "s" } }),
        baseElement({ id: "task", type: "shape", shape: "bpmn25", text: "<p>Task</p>", style: { fc: "#E3F2E8", sc: "#6D9F89", sw: 2, ss: "s", tfs: 12, ta: "m", tva: "m" } }),
        baseElement({ id: "gate", type: "shape", shape: "bpmn34", text: "<p></p>", style: { fc: "#fff", sc: "#111827", sw: 2 } }),
        baseElement({ id: "evt", type: "shape", shape: "bpmn43-se", text: "<p></p>", style: { fc: "#fff", sc: "#111827", sw: 2 } }),
        baseElement({ id: "rounded", type: "shape", shape: "1", text: "<p></p>", style: { fc: "#fff", sc: "#111827", sw: 2, sr: [50, 50, 50, 50] } }),
      ]),
    );
    const shapes = board.elements.filter((element) => element.kind === "shape");
    expect(shapes[0]?.data).toMatchObject({ shape: "rect", fillEnabled: false, strokeDash: "dashed", radius: 8 });
    expect(shapes[1]?.data).toMatchObject({ shape: "rect", radius: 16 });
    expect(shapes[2]?.data).toMatchObject({ shape: "diamond" });
    expect(shapes[3]?.data).toMatchObject({ shape: "ellipse" });
    // 50% of half the 40px short side = 10px.
    expect(shapes[4]?.data).toMatchObject({ shape: "rect", radius: 10 });
    // The task label is centred on the shape like UniDraw draws it.
    const label = board.elements.find((element) => element.kind === "text" && element.data["text"] === "Task");
    expect(label?.data).toMatchObject({ align: "center", nowrap: true });
  });

  it("sizes UniDraw shape labels from lineHeight and line count without extra slack", () => {
    const board = parseUnidrawJson(
      unidrawDoc([
        baseElement({
          id: "pill",
          type: "shape",
          shape: "1",
          position: { x: 0, y: 0 },
          size: { width: 240, height: 80 },
          text: "<p>WARM-UP</p>",
          style: { fc: "#fef3c7", sc: "#92400e", sr: [100, 100, 100, 100], tfs: 30, ta: "m", tva: "m" },
        }),
        baseElement({
          id: "multi",
          type: "shape",
          shape: "1",
          position: { x: 0, y: 100 },
          size: { width: 240, height: 120 },
          text: "<p>Line 1</p><p>Line 2</p>",
          style: { fc: "#fff", sc: "#111827", tfs: 20, tlh: 1.2, ta: "m", tva: "m" },
        }),
      ]),
    );
    const warm = board.elements.find((element) => element.kind === "text" && element.data["text"] === "WARM-UP");
    expect(warm?.h).toBe(Math.ceil(30 * 1.1));
    expect(warm?.y).toBe((80 - Math.ceil(30 * 1.1)) / 2);
    const multi = board.elements.find((element) => element.kind === "text" && element.data["text"] === "Line 1\nLine 2");
    expect(multi?.h).toBe(Math.ceil(2 * 20 * 1.2));
  });

  it("imports text without `tw` as non-wrapping and keeps `tlh` as the line height", () => {
    const board = parseUnidrawJson(
      unidrawDoc([
        baseElement({ id: "one", type: "text", text: "<p>One line</p>", style: { tfs: 12, tc: "#3A3A3A", ta: "s" } }),
        baseElement({ id: "wrap", type: "text", text: "<ol><li>a</li><li>b</li></ol>", style: { tfs: 12, tw: true, tlh: 1.6, ta: "s" } }),
      ]),
    );
    const [one, wrap] = board.elements.filter((element) => element.kind === "text");
    expect(one?.data).toMatchObject({ nowrap: true, lineHeight: 1.1 });
    expect(wrap?.data["nowrap"]).toBe(false);
    expect(wrap?.data).toMatchObject({ lineHeight: 1.6, text: "1. a\n2. b" });
    expect(wrap?.h).toBe(40);
  });

  it("keeps the visible crop region of an image inside its full box", () => {
    const dataUrl = `data:image/png;base64,${PNG_1PX_BASE64}`;
    const board = parseUnidrawJson(
      unidrawDoc(
        [
          baseElement({
            id: "img",
            type: "image",
            fileId: "f1",
            position: { x: 100, y: 200 },
            size: { width: 400, height: 200 },
            crop: { x: 0.25, y: 0.5, width: 0.5, height: 0.25 },
          }),
        ],
        { f1: { dataURL: dataUrl } },
      ),
    );
    const image = board.elements[0];
    expect(image).toMatchObject({ x: 200, y: 300, w: 200, h: 50 });
    expect(image?.data["crop"]).toEqual({ x: 0.25, y: 0.5, width: 0.5, height: 0.25 });
  });

  it("keeps transparent frames invisible while preserving their names", () => {
    const board = parseUnidrawJson(
      unidrawDoc([
        baseElement({ id: "fr", type: "frame", text: "<p>Lesson</p>", style: { fc: "transparent", sc: "transparent", tfs: 13, tc: "#CCCCCC", sw: 2 } }),
      ]),
    );
    const frame = board.elements.find((element) => element.kind === "shape");
    expect(frame?.data).toMatchObject({ fillEnabled: false, strokeEnabled: false });
    expect(board.elements.find((element) => element.kind === "text")?.data["text"]).toBe("Lesson");
  });

  it("imports images whose bytes live in files and skips missing/cropped-detail noise", () => {
    const dataUrl = `data:image/png;base64,${PNG_1PX_BASE64}`;
    const board = parseUnidrawJson(
      unidrawDoc(
        [
          baseElement({ type: "image", fileId: "f1", crop: { x: 0, y: 0, width: 1, height: 1 } }),
          baseElement({ id: "el-2", type: "image", fileId: "missing" }),
        ],
        { f1: { dataURL: dataUrl } },
      ),
    );
    expect(board.assets).toHaveLength(1);
    expect(board.assets[0]).toMatchObject({ id: "f1", mime: "image/png", width: 1, height: 1 });
    const images = board.elements.filter((element) => element.kind === "image");
    expect(images).toHaveLength(1);
    expect(images[0]?.assetId).toBe("f1");
    // The asset referenced only by a missing image must not be uploaded.
    expect(board.notes.some((note) => note.includes("without embedded data"))).toBe(true);
  });

  it("does not upload files that nothing references", () => {
    const board = parseUnidrawJson(
      unidrawDoc([baseElement({ type: "text", text: "<p>x</p>", style: {} })], {
        unused: { dataURL: `data:image/png;base64,${PNG_1PX_BASE64}` },
      }),
    );
    expect(board.assets).toHaveLength(0);
  });

  it("converts lines from tip points, arrowhead flags and dash style", () => {
    const board = parseUnidrawJson(
      unidrawDoc([
        baseElement({
          type: "line",
          points: [],
          tipPoints: {
            start: { position: { x: 10, y: 20 }, absolutePosition: { x: 10, y: 20 } },
            end: { position: { x: 110, y: 70 }, absolutePosition: { x: 110, y: 70 } },
          },
          style: { sc: "#CCCCCC", sw: 3, ss: "do", let: 1, lst: 0 },
        }),
      ]),
    );
    const arrow = board.elements[0];
    expect(arrow?.kind).toBe("arrow");
    expect(arrow).toMatchObject({ x: 10, y: 20, w: 100, h: 50, data: { points: [0, 0, 100, 50], strokeWidth: 3, arrowhead: "end", strokeDash: "dotted" } });
  });

  it("rejects non-UniDraw JSON with a readable error", () => {
    expect(() => parseUnidrawJson('{"hello": 1}')).toThrow(ImportParseError);
    expect(() => parseUnidrawJson("not json")).toThrow(ImportParseError);
  });

  it("decodes the unidraw-data-v2 clipboard payload", () => {
    const elements = [baseElement({ type: "text", text: "<p>Pasted</p>", style: { tfs: 20 } })];
    const payload = { type: "unidraw/clipboard", boardId: "b", copyType: "elements", data: elements };
    const bytes = new TextEncoder().encode(JSON.stringify(payload));
    const shifted = new Uint8Array(bytes.length);
    for (let i = 0; i < bytes.length; i += 1) shifted[i] = ((bytes[i] ?? 0) + 59) & 0xff;
    let binary = "";
    for (const byte of shifted) binary += String.fromCharCode(byte);
    const html = `<span data-unidraw="&lt;--(unidraw-data-v2)${btoa(binary)}(/unidraw-data-v2)--&gt;"></span>`;
    const board = parseUnidrawClipboard(html);
    expect(board?.elements).toHaveLength(1);
    expect(board?.elements[0]?.data["text"]).toBe("Pasted");
  });

  it("allows fontSize down to 1", () => {
    const board = parseUnidrawJson(
      unidrawDoc([
        baseElement({ id: "fs-1", type: "text", text: "<p>tiny</p>", style: { tfs: 1 } }),
        baseElement({ id: "fs-sub", type: "text", text: "<p>sub</p>", style: { tfs: 0.4 } }),
      ]),
    );
    expect(board.elements[0]?.data["fontSize"]).toBe(1);
    expect(board.elements[1]?.data["fontSize"]).toBe(1);
  });
});

describe("Miro clipboard parser", () => {
  function miroPayload(): unknown {
    return {
      isProtected: false,
      boardId: "bTBja0JvYXJkSWQ=",
      version: 2,
      data: {
        objects: [
          {
            id: "0",
            type: 14,
            widgetData: {
              type: "frame",
              json: {
                _position: { offsetPx: { x: 500, y: 400 }, schema: "canvasOffsetPx" },
                _parent: null,
                size: { width: 400, height: 300 },
                scale: { scale: 1 },
                rotation: { rotation: 0 },
                text: "Lesson",
                style: '{"bc":16777215}',
              },
            },
          },
          {
            id: "1",
            type: 14,
            widgetData: {
              type: "sticker",
              json: {
                _parent: { index: 0 },
                _position: { offsetPx: { x: 100, y: 80 }, schema: "parentOffsetPx" },
                size: { width: 120, height: 90 },
                scale: { scale: 1 },
                rotation: { rotation: 0 },
                text: "<p>Hello <strong>there</strong></p>",
                style: '{"sbc":16775070,"tc":1710618,"ta":"c"}',
              },
            },
          },
          {
            id: "2",
            type: 10,
            items: [1],
          },
          {
            id: "3",
            type: 14,
            widgetData: {
              type: "paint",
              json: {
                _parent: null,
                _position: { offsetPx: { x: 900, y: 500 }, schema: "canvasOffsetPx" },
                points: [{ x: 10, y: 10 }, { x: 60, y: 40 }, { x: 110, y: 10 }],
                scale: { scale: 2 },
                style: '{"lc":3355443,"t":3,"lo":0.5}',
              },
            },
          },
          {
            id: "4",
            type: 14,
            widgetData: {
              type: "line",
              json: {
                _parent: null,
                _position: null,
                primary: { point: { x: 1, y: 0.5 }, widgetIndex: 0 },
                secondary: { point: { x: 0, y: 0.5 }, widgetIndex: 1 },
                style: '{"lc":3355443,"t":2,"ls":1,"a_start":0,"a_end":9}',
                line: { captions: [] },
              },
            },
          },
        ],
      },
    };
  }

  it("decodes miro-data-v1 clipboard HTML and maps widgets", () => {
    const html = encodeMiroClipboardForTests(miroPayload());
    const board = parseMiroClipboard(html);
    const frame = board.elements.find((element) => element.kind === "shape");
    // Frame bounds from its centre: (500,400) at 400×300 → (300,250).
    expect(frame).toMatchObject({ x: 300, y: 250, w: 400, h: 300 });
    const frameTitle = board.elements.find((element) => element.kind === "text" && element.data["text"] === "Lesson");
    expect(frameTitle).toBeDefined();

    // Sticker is parent-relative: parent top-left (300,250) + offset (100,80) → centre (400,330) minus half (60,45).
    const sticky = board.elements.find((element) => element.kind === "sticky");
    expect(sticky).toMatchObject({ x: 340, y: 285, w: 120, h: 90 });
    expect(sticky?.data).toMatchObject({ text: "Hello there", color: "yellow", fill: "#fff79e", textColor: "#1a1a1a" });
    expect(sticky?.data["marks"]).toEqual([{ start: 6, end: 11, bold: true }]);

    // Ink is recentred and scaled; opacity folds into the stroke colour alpha.
    const ink = board.elements.find((element) => element.kind === "freehand");
    expect(ink).toMatchObject({ x: 800, y: 470, w: 200, h: 60 });
    expect(ink?.data["points"]).toEqual([0, 0, 100, 60, 200, 0]);
    expect(ink?.data["strokeWidth"]).toBe(6);
    expect(ink?.data["stroke"]).toBe("#33333380");
    // The group object (type 10) is not an element.
    expect(board.summary["skipped"]).toBeUndefined();
  });

  it("connects line endpoints to the attached widgets' bounds", () => {
    const html = encodeMiroClipboardForTests(miroPayload());
    const board = parseMiroClipboard(html);
    const arrow = board.elements.find((element) => element.kind === "arrow");
    // From frame right edge (700, 400) to sticker left edge (340, 330).
    expect(arrow).toMatchObject({ x: 340, y: 330, w: 360, h: 70 });
    expect(arrow?.data).toMatchObject({ points: [360, 70, 0, 0], arrowhead: "end", strokeDash: "dashed" });
  });

  it("imports Miro ffn font families", () => {
    const payload = {
      data: {
        objects: [
          {
            id: "0",
            type: 14,
            widgetData: {
              type: "text",
              json: {
                _parent: null,
                _position: { offsetPx: { x: 0, y: 0 }, schema: "canvasOffsetPx" },
                size: { width: 200, height: 40 },
                scale: { scale: 1 },
                rotation: { rotation: 0 },
                text: "<p>Serif text</p>",
                style: '{"ffn":"EB Garamond","fs":14,"ta":"l"}',
              },
            },
          },
          {
            id: "1",
            type: 14,
            widgetData: {
              type: "sticker",
              json: {
                _parent: null,
                _position: { offsetPx: { x: 300, y: 0 }, schema: "canvasOffsetPx" },
                size: { width: 120, height: 120 },
                scale: { scale: 1 },
                rotation: { rotation: 0 },
                text: "<p>Mono</p>",
                style: '{"ffn":"IBM Plex Mono"}',
              },
            },
          },
        ],
      },
    };
    const board = parseMiroClipboard(JSON.stringify(payload));
    const text = board.elements.find((element) => element.kind === "text");
    expect(text?.data["fontFamily"]).toBe("serif");
    const sticky = board.elements.find((element) => element.kind === "sticky");
    expect(sticky?.data["fontFamily"]).toBe("mono");
  });

  it("accepts the raw JSON envelope as well as HTML", () => {
    const board = parseMiroClipboard(JSON.stringify(miroPayload()));
    expect(board.elements.length).toBeGreaterThan(3);
  });

  it("reports skipped clipboard image references instead of inventing pixels", () => {
    const payload = miroPayload() as { data: { objects: unknown[] } };
    payload.data.objects.push({
      id: "5",
      type: 14,
      widgetData: {
        type: "image",
        json: {
          _parent: null,
          _position: { offsetPx: { x: 0, y: 0 }, schema: "canvasOffsetPx" },
          crop: { x: 0, y: 0, width: 200, height: 100 },
          resource: { id: "r1", width: 200, height: 100 },
          scale: { scale: 1 },
          style: "{}",
        },
      },
    });
    const board = parseMiroClipboard(JSON.stringify(payload));
    expect(board.summary["image"]).toBeUndefined();
    expect(board.summary["skipped"]).toBe(1);
    expect(board.notes.some((note) => note.includes("image references"))).toBe(true);
  });

  it("allows fontSize down to 1", () => {
    const payload = {
      isProtected: false,
      boardId: "bTBja0JvYXJkSWQ=",
      version: 2,
      data: {
        objects: [
          {
            id: "0",
            type: 14,
            widgetData: {
              type: "text",
              json: {
                _position: { offsetPx: { x: 0, y: 0 }, schema: "canvasOffsetPx" },
                size: { width: 100, height: 20 },
                scale: { scale: 1 },
                text: "<p>tiny</p>",
                style: '{"fs":1}',
              },
            },
          },
          {
            id: "1",
            type: 14,
            widgetData: {
              type: "text",
              json: {
                _position: { offsetPx: { x: 0, y: 40 }, schema: "canvasOffsetPx" },
                size: { width: 100, height: 20 },
                scale: { scale: 1 },
                text: "<p>sub</p>",
                style: '{"fs":0.4}',
              },
            },
          },
        ],
      },
    };
    const board = parseMiroClipboard(JSON.stringify(payload));
    expect(board.elements[0]?.data["fontSize"]).toBe(1);
    expect(board.elements[1]?.data["fontSize"]).toBe(1);
  });

  it("fails loudly when there is no Miro payload", () => {
    expect(() => parseMiroClipboard("<p>just html</p>")).toThrow(ImportParseError);
  });
});

describe("BPMN 2.0 parser", () => {
  const xml = `<?xml version="1.0"?>
<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL"
  xmlns:bpmndi="http://www.omg.org/spec/BPMN/20100524/DI"
  xmlns:dc="http://www.omg.org/spec/DD/20100524/DC"
  xmlns:di="http://www.omg.org/spec/DD/20100524/DI">
  <bpmn:process id="P1">
    <bpmn:startEvent id="s1" name="Start" />
    <bpmn:task id="t1" name="Do &amp; check" />
    <bpmn:exclusiveGateway id="g1" name="OK?" />
    <bpmn:sequenceFlow id="f1" sourceRef="s1" targetRef="t1" />
  </bpmn:process>
  <bpmndi:BPMNDiagram id="D1">
    <bpmndi:BPMNPlane bpmnElement="P1">
      <bpmndi:BPMNShape bpmnElement="s1"><dc:Bounds x="10" y="20" width="36" height="36" /></bpmndi:BPMNShape>
      <bpmndi:BPMNShape bpmnElement="t1"><dc:Bounds x="100" y="40" width="120" height="80" /></bpmndi:BPMNShape>
      <bpmndi:BPMNShape bpmnElement="g1"><dc:Bounds x="280" y="50" width="60" height="60" /></bpmndi:BPMNShape>
      <bpmndi:BPMNEdge bpmnElement="f1"><di:waypoint x="46" y="38" /><di:waypoint x="100" y="80" /></bpmndi:BPMNEdge>
    </bpmndi:BPMNPlane>
  </bpmndi:BPMNDiagram>
</bpmn:definitions>`;

  it("maps flow nodes to shapes with separate label text and flows to arrows", () => {
    const board = parseBpmn(xml);
    const shapes = board.elements.filter((element) => element.kind === "shape");
    expect(shapes.map((shape) => shape.data["shape"]).sort()).toEqual(["diamond", "ellipse", "rect"]);
    expect(shapes.find((shape) => shape.data["shape"] === "diamond")).toMatchObject({ x: 280, y: 50, w: 60, h: 60 });
    const labels = board.elements.filter((element) => element.kind === "text").map((label) => label.data["text"]);
    expect(labels).toEqual(expect.arrayContaining(["Start", "Do & check", "OK?"]));
    const arrow = board.elements.find((element) => element.kind === "arrow");
    expect(arrow).toMatchObject({ x: 46, y: 38, w: 54, h: 42, data: { arrowhead: "end" } });
  });

  it("lays out nodes that have no diagram coordinates instead of dropping them", () => {
    const noDi = `<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL">
      <bpmn:process id="P1"><bpmn:task id="t1" name="Orphan" /></bpmn:process>
    </bpmn:definitions>`;
    const board = parseBpmn(noDi);
    expect(board.elements.filter((element) => element.kind === "shape")).toHaveLength(1);
  });

  it("refuses non-BPMN XML", () => {
    expect(() => parseBpmn("<svg><rect/></svg>")).toThrow(ImportParseError);
    expect(() => parseBpmn("<broken")).toThrow(ImportParseError);
  });
});

describe("format detection", () => {
  it("recognises each format and rejects unknown input", () => {
    expect(detectImportFormat("<bpmn:definitions xmlns:bpmn=\"http://www.omg.org/spec/BPMN/20100524/MODEL\"><bpmn:process id=\"p\"/></bpmn:definitions>")).toBe("bpmn");
    expect(detectImportFormat(unidrawDoc([]))).toBe("unidraw");
    expect(detectImportFormat(encodeMiroClipboardForTests({ data: { objects: [] } }))).toBe("miro");
    expect(detectImportFormat("hello")).toBeNull();
  });

  it("throws a readable error for unrecognised content", () => {
    expect(() => parseImport("hello", null)).toThrow(ImportParseError);
  });
});

describe("shared helpers", () => {
  it("maps Miro integer colours and -1 none", () => {
    expect(miroColor(16775070)).toBe("#fff79e");
    expect(miroColor(-1)).toBeNull();
    expect(miroColor(0)).toBe("#000000");
  });

  it("parses CSS colours into our hex format", () => {
    expect(parseCssColor("#ABC")).toBe("#aabbcc");
    expect(parseCssColor("rgba(255, 0, 0, 0.5)")).toBe("#ff000080");
    expect(parseCssColor("transparent")).toBeNull();
    expect(parseCssColor("red")).toBe("#ff0000");
  });

  it("picks the nearest sticky preset", () => {
    expect(nearestStickyColor("#fff79e")).toBe("yellow");
    expect(nearestStickyColor("#bfdbfe")).toBe("blue");
    expect(nearestStickyColor("#fbcfe8")).toBe("pink");
  });

  it("converts HTML lists and line breaks to plain text with marks", () => {
    const rich = htmlToRichText("<p>one</p><ul><li>a</li><li>b</li></ul><p><span style=\"color:#ff0000; font-weight:bold\">red</span></p>");
    expect(rich.text).toContain("one");
    expect(rich.text).toContain("• a");
    expect(rich.text).toContain("• b");
    expect(rich.marks.some((mark) => mark.bold && mark.color === "#ff0000")).toBe(true);
    expect(htmlToPlainText("<div>A<br/>B</div>")).toBe("A\nB");
    expect(htmlToPlainText("<p>A</p>\n<p>B</p>")).toBe("A\nB");
  });

  it("extracts base64 between clipboard markers and tolerates HTML entities", () => {
    const html = `&lt;span data-meta="&lt;--(miro-data-v1)QUJD(/miro-data-v1)--&gt;"&gt;`;
    expect(extractClipboardPayload(html, "miro-data-v1")).toBe("QUJD");
    expect(extractClipboardPayload("nope", "miro-data-v1")).toBeNull();
  });

  it("calibrates the byte shift when the preferred one is wrong", () => {
    const bytes = new TextEncoder().encode('{"a":1}');
    const shiftedBytes = new Uint8Array(bytes.map((byte) => (byte + 7) & 0xff));
    let binary = "";
    for (const byte of shiftedBytes) binary += String.fromCharCode(byte);
    const decoded = decodeClipboardPayload(btoa(binary), 59, (value) => typeof (value as { a?: unknown }).a === "number");
    expect(decoded?.payload).toEqual({ a: 1 });
    expect(decoded?.shift).toBe(249); // adding 249 undoes the encoder's +7
  });

  it("parses XML text, CDATA and attributes", () => {
    const root = parseXml(`<?xml version="1.0"?><a x="1 &amp; 2"><b><![CDATA[<raw>]]></b>t</a>`);
    expect(root.name).toBe("a");
    expect(root.attrs["x"]).toBe("1 & 2");
    expect(root.children[0]?.text).toBe("<raw>");
    expect(root.text).toBe("t");
  });

  it("reads PNG dimensions from a data URL", () => {
    const parsed = parseDataUrl(`data:image/png;base64,${PNG_1PX_BASE64}`);
    expect(parsed?.mime).toBe("image/png");
    expect(imageSize(parsed?.bytes ?? new Uint8Array())).toEqual({ width: 1, height: 1 });
  });
});
