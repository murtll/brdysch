// BPMN 2.0 (OMG) XML → ImportedBoard. Flow nodes become our shapes/text, sequence flows arrows.
// Geometry comes from the BPMNDI section; elements without DI are laid out in a row so nothing vanishes.

import { ImportCollector, ImportParseError, round2, type ImportedBoard } from "./types";
import { attrNumber, childrenNamed, firstChild, parseXml, type XmlElement } from "./xml";

const BPMN_MODEL_NS = "http://www.omg.org/spec/BPMN/20100524/MODEL";

interface Bounds {
  x: number;
  y: number;
  w: number;
  h: number;
}

interface FlowNode {
  id: string;
  name: string;
  kind: "event" | "activity" | "gateway";
  fill: string;
  stroke: string;
  shape: "rect" | "ellipse" | "diamond";
}

interface Point {
  x: number;
  y: number;
}

const GATEWAY_KINDS = [
  "exclusiveGateway",
  "parallelGateway",
  "inclusiveGateway",
  "eventBasedGateway",
  "complexGateway",
];

const ACTIVITY_KINDS = [
  "task",
  "userTask",
  "serviceTask",
  "scriptTask",
  "manualTask",
  "sendTask",
  "receiveTask",
  "businessRuleTask",
  "callActivity",
  "subProcess",
  "transaction",
  "adHocSubProcess",
];



function isBpmnModel(root: XmlElement): boolean {
  const modelNamespace = root.attrs["xmlns:bpmn"] ?? root.attrs["xmlns"] ?? "";
  if (modelNamespace === BPMN_MODEL_NS) return true;
  // Accept files that use the default namespace or another prefix with un-prefixed local names.
  return root.name === "definitions" && root.children.some((child) => child.name === "process");
}

function shapeForNode(tag: string): FlowNode["kind"] | null {
  if (GATEWAY_KINDS.includes(tag)) return "gateway";
  if (ACTIVITY_KINDS.includes(tag)) return "activity";
  if (tag === "event" || tag === "startEvent" || tag === "endEvent" || tag === "intermediateCatchEvent" ||
      tag === "intermediateThrowEvent" || tag === "boundaryEvent") {
    return "event";
  }
  if (tag.endsWith("Event")) return "event";
  if (tag.endsWith("Task")) return "activity";
  return null;
}

function collectNodes(root: XmlElement): Map<string, FlowNode> {
  const nodes = new Map<string, FlowNode>();
  const visit = (element: XmlElement): void => {
    for (const child of element.children) {
      const kind = shapeForNode(child.name);
      if (kind !== null) {
        const id = child.attrs["id"];
        if (id !== undefined) {
          const name = (child.attrs["name"] ?? "").trim();
          nodes.set(id, {
            id,
            name,
            kind,
            fill: kind === "activity" ? "#ffffff" : kind === "event" ? "#ffffff" : "#ffffff",
            stroke: "#111827",
            shape: kind === "event" ? "ellipse" : kind === "gateway" ? "diamond" : "rect",
          });
        }
      }
      if (child.name !== "laneSet") visit(child);
    }
  };
  visit(root);
  return nodes;
}

function collectBounds(diagram: XmlElement): Map<string, Bounds> {
  const bounds = new Map<string, Bounds>();
  const visit = (element: XmlElement): void => {
    if (element.name === "BPMNShape") {
      const id = element.attrs["bpmnElement"];
      const boundsElement = firstChild(element, "Bounds");
      if (id !== undefined && boundsElement) {
        const x = attrNumber(boundsElement, "x") ?? 0;
        const y = attrNumber(boundsElement, "y") ?? 0;
        const w = attrNumber(boundsElement, "width") ?? 0;
        const h = attrNumber(boundsElement, "height") ?? 0;
        if (w > 0 && h > 0) bounds.set(id, { x, y, w, h });
      }
    }
    for (const child of element.children) visit(child);
  };
  visit(diagram);
  return bounds;
}

function collectWaypoints(diagram: XmlElement): Map<string, Point[]> {
  const ways = new Map<string, Point[]>();
  const visit = (element: XmlElement): void => {
    if (element.name === "BPMNEdge") {
      const id = element.attrs["bpmnElement"];
      const points = childrenNamed(element, "waypoint")
        .map((point) => ({ x: attrNumber(point, "x") ?? 0, y: attrNumber(point, "y") ?? 0 }));
      if (id !== undefined && points.length >= 2) ways.set(id, points);
    }
    for (const child of element.children) visit(child);
  };
  visit(diagram);
  return ways;
}

function collectLanes(root: XmlElement): { id: string; name: string }[] {
  const lanes: { id: string; name: string }[] = [];
  const visit = (element: XmlElement): void => {
    if (element.name === "lane") {
      lanes.push({ id: element.attrs["id"] ?? "", name: (element.attrs["name"] ?? "").trim() });
    }
    for (const child of element.children) visit(child);
  };
  visit(root);
  return lanes;
}

function collectSequenceFlows(root: XmlElement): { id: string; source: string; target: string; name: string }[] {
  const flows: { id: string; source: string; target: string; name: string }[] = [];
  const visit = (element: XmlElement): void => {
    if (element.name === "sequenceFlow") {
      const source = element.attrs["sourceRef"];
      const target = element.attrs["targetRef"];
      if (source !== undefined && target !== undefined) {
        flows.push({ id: element.attrs["id"] ?? "", source, target, name: (element.attrs["name"] ?? "").trim() });
      }
    }
    for (const child of element.children) visit(child);
  };
  visit(root);
  return flows;
}

function nodeCenter(bounds: Bounds): Point {
  return { x: bounds.x + bounds.w / 2, y: bounds.y + bounds.h / 2 };
}

function arrowFromPoints(points: Point[]): { x: number; y: number; w: number; h: number; points: number[] } {
  const first = points[0] ?? { x: 0, y: 0 };
  const last = points[points.length - 1] ?? first;
  const minX = Math.min(first.x, last.x);
  const minY = Math.min(first.y, last.y);
  return {
    x: minX,
    y: minY,
    w: Math.abs(last.x - first.x),
    h: Math.abs(last.y - first.y),
    points: [first.x - minX, first.y - minY, last.x - minX, last.y - minY],
  };
}

function shortenToBounds(from: Point, to: Point, target: Bounds): Point {
  // Stop the arrow at the target shape's boundary instead of its centre.
  const dx = from.x - to.x;
  const dy = from.y - to.y;
  if (dx === 0 && dy === 0) return to;
  const halfW = target.w / 2;
  const halfH = target.h / 2;
  const scale = Math.min(
    dx === 0 ? Infinity : halfW / Math.abs(dx),
    dy === 0 ? Infinity : halfH / Math.abs(dy),
  );
  if (!Number.isFinite(scale) || scale >= 1) return to;
  return { x: to.x + dx * scale, y: to.y + dy * scale };
}

function shortenFromBounds(from: Point, to: Point, source: Bounds): Point {
  return shortenToBounds(to, from, source);
}

export function parseBpmn(xml: string): ImportedBoard {
  let root: XmlElement;
  try {
    root = parseXml(xml);
  } catch (error) {
    throw new ImportParseError(`The file is not valid XML: ${error instanceof Error ? error.message : "parse error"}`);
  }
  if (root.name !== "definitions" || !isBpmnModel(root)) {
    throw new ImportParseError("The file is not a BPMN 2.0 diagram (expected a bpmn:definitions root)");
  }

  const collector = new ImportCollector("bpmn");
  const nodes = collectNodes(root);
  const diagrams = root.children.filter((child) => child.name === "BPMNDiagram");
  const bounds = new Map<string, Bounds>();
  const waypoints = new Map<string, Point[]>();
  for (const diagram of diagrams) {
    for (const [id, value] of collectBounds(diagram)) bounds.set(id, value);
    for (const [id, value] of collectWaypoints(diagram)) waypoints.set(id, value);
  }

  // Layout nodes missing DI in a simple grid after everything placed.
  let fallbackCursor = 0;
  let maxY = 0;
  for (const value of bounds.values()) maxY = Math.max(maxY, value.y + value.h + 80);
  const fallbackBounds = (): Bounds => {
    const x = 80 + (fallbackCursor % 4) * 260;
    const y = maxY + Math.floor(fallbackCursor / 4) * 180;
    fallbackCursor += 1;
    return { x, y, w: 180, h: 80 };
  };

  const positioned = new Map<string, Bounds>();
  for (const node of nodes.values()) {
    const b = bounds.get(node.id) ?? fallbackBounds();
    positioned.set(node.id, b);
    collector.add({
      kind: "shape",
      x: round2(b.x),
      y: round2(b.y),
      w: round2(b.w),
      h: round2(b.h),
      z: 1,
      data: {
        shape: node.shape,
        fill: node.fill,
        stroke: node.stroke,
        strokeWidth: 2,
        fillEnabled: node.shape !== "diamond",
        strokeEnabled: true,
      },
    });
    if (node.name.length > 0) {
      const fontSize = node.shape === "ellipse" ? 12 : 14;
      collector.add({
        kind: "text",
        x: round2(b.x + 8),
        y: round2(b.y + (node.shape === "ellipse" ? b.h / 2 - fontSize : 6)),
        w: round2(Math.max(40, b.w - 16)),
        h: round2(fontSize * 1.4),
        z: 2,
        data: {
          text: node.name,
          fontSize,
          align: node.shape === "ellipse" ? "center" : "center",
          color: "#111827",
          nowrap: false,
          marks: [],
        },
      });
    }
  }

  // Lanes → labelled frames drawn as outline shapes beneath everything.
  const lanes = collectLanes(root);
  let laneZ = -10;
  for (const lane of lanes) {
    const b = bounds.get(lane.id);
    if (!b) continue;
    collector.add({
      kind: "shape",
      x: round2(b.x),
      y: round2(b.y),
      w: round2(b.w),
      h: round2(b.h),
      z: laneZ,
      data: { shape: "rect", fill: "#ffffff", stroke: "#9ca3af", strokeWidth: 1, fillEnabled: false, strokeEnabled: true },
    });
    if (lane.name.length > 0) {
      collector.add({
        kind: "text",
        x: round2(b.x + 8),
        y: round2(b.y + 6),
        w: round2(Math.max(40, b.w - 16)),
        h: 18,
        z: laneZ + 0.5,
        data: { text: lane.name, fontSize: 12, align: "left", color: "#6b7280", nowrap: false, marks: [] },
      });
    }
    laneZ += 1;
  }

  const flows = collectSequenceFlows(root);
  let skippedFlows = 0;
  let bentFlows = 0;
  for (const flow of flows) {
    const sourceBounds = positioned.get(flow.source);
    const targetBounds = positioned.get(flow.target);
    const explicit = waypoints.get(flow.id);
    let start: Point;
    let end: Point;
    if (explicit && explicit.length >= 2) {
      start = explicit[0] ?? { x: 0, y: 0 };
      end = explicit[explicit.length - 1] ?? start;
      if (explicit.length > 2) bentFlows += 1;
    } else if (sourceBounds && targetBounds) {
      const s = nodeCenter(sourceBounds);
      const t = nodeCenter(targetBounds);
      start = shortenFromBounds(s, t, sourceBounds);
      end = shortenToBounds(s, t, targetBounds);
      if (Math.hypot(end.x - start.x, end.y - start.y) < 4) {
        skippedFlows += 1;
        continue;
      }
    } else {
      skippedFlows += 1;
      continue;
    }
    const arrow = arrowFromPoints([start, end]);
    collector.add({
      kind: "arrow",
      x: round2(arrow.x),
      y: round2(arrow.y),
      w: round2(arrow.w),
      h: round2(arrow.h),
      z: 3,
      data: { points: arrow.points.map(round2), stroke: "#111827", strokeWidth: 2, arrowhead: "end" },
    });
    if (flow.name.length > 0) {
      const mid = { x: (start.x + end.x) / 2, y: (start.y + end.y) / 2 - 18 };
      collector.add({
        kind: "text",
        x: round2(mid.x),
        y: round2(mid.y),
        w: 120,
        h: 18,
        z: 4,
        data: { text: flow.name, fontSize: 12, align: "left", color: "#374151", nowrap: false, marks: [] },
      });
    }
  }

  if (collector.elements.length === 0) {
    throw new ImportParseError("The BPMN file contains no diagram elements");
  }
  // Anything we drew as generic shapes: note the simplifications once.
  const hasEvents = [...nodes.values()].some((node) => node.kind === "event");
  if (hasEvents) collector.note("Events are imported as plain circles; event icons and boundary attachments are not drawn");
  if ([...nodes.values()].some((node) => node.kind === "gateway")) {
    collector.note("Gateways are imported as plain diamonds; the gateway type marker is not drawn");
  }
  if (bentFlows > 0) {
    collector.note("Multi-point sequence flows were straightened between their endpoints", bentFlows);
  }
  if (skippedFlows > 0) {
    collector.note("Some sequence flows without layout coordinates were skipped", skippedFlows);
  }
  return collector.finish();
}
